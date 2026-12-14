const fs = require("node:fs");
const express = require("express");
const config = require("./config");
const db = require("./db");
const bus = require("./bus");
const worker = require("./worker");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));

const rateHits = new Map();
function jobRateLimit(req, res, next) {
  const key = req.ip || "unknown";
  const now = Date.now();
  const recent = (rateHits.get(key) || []).filter((time) => now - time < 60_000);
  if (recent.length >= config.maxJobsPerMinute) {
    return res.status(429).json({ error: "Too many jobs queued. Try again shortly." });
  }
  recent.push(now);
  rateHits.set(key, recent);
  return next();
}

function validateJobInput(body) {
  const keyword = typeof body?.keyword === "string" ? body.keyword.trim() : "";
  const pages =
    body?.pages === undefined || body?.pages === null
      ? config.defaultPages
      : Number(body.pages);

  if (keyword.length < 2 || keyword.length > 160) {
    throw new HttpError(400, "keyword must be between 2 and 160 characters");
  }
  if (!Number.isInteger(pages) || pages < 1 || pages > config.maxPages) {
    throw new HttpError(400, `pages must be between 1 and ${config.maxPages}`);
  }
  return { keyword, pages };
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    uptime: process.uptime(),
    config: {
      sheetsConfigured: config.sheetsConfigured,
      workerEnabled: config.workerEnabled,
    },
  });
});

app.get("/api/config", (_req, res) => {
  res.json({
    config: {
      sheetsConfigured: config.sheetsConfigured,
      sheetIdConfigured: Boolean(config.sheetId),
      credentialsConfigured: fs.existsSync(config.serviceAccountFile),
      instagramConfigured: Boolean(config.username && config.password),
      defaultPages: config.defaultPages,
      maxPages: config.maxPages,
      cacheTtlHours: config.cacheTtlHours,
      workerEnabled: config.workerEnabled,
      stats: db.getStats(),
    },
  });
});

app.post("/api/jobs", jobRateLimit, (req, res) => {
  const { keyword, pages } = validateJobInput(req.body);
  const job = db.createJob({ keyword, pages });
  bus.publish(job.id);
  res.status(201).json({ job });
});

app.get("/api/jobs", (req, res) => {
  res.json({ jobs: db.listJobs(Number(req.query.limit) || 50) });
});

app.get("/api/jobs/:id/stream", (req, res) => {
  const job = db.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "Job not found" });

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  const sendSnapshot = () => {
    const fresh = db.getJob(req.params.id);
    if (!fresh) return;
    const payload = {
      job: fresh,
      results: db.listResults(fresh.id),
      events: db.listEvents(fresh.id, 50),
    };
    res.write(`event: snapshot\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  sendSnapshot();
  const unsubscribe = bus.subscribe(req.params.id, sendSnapshot);
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
  heartbeat.unref?.();

  req.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
  return undefined;
});

app.get("/api/jobs/:id", (req, res) => {
  const job = db.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "Job not found" });
  res.json({
    job,
    results: db.listResults(job.id),
    events: db.listEvents(job.id, 50),
  });
});

app.delete("/api/jobs/:id", (req, res) => {
  const job = db.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "Job not found" });
  if (!["queued", "running"].includes(job.status)) {
    return res.status(409).json({ error: "Job has already finished" });
  }
  const updated =
    job.status === "queued"
      ? db.updateJob(job.id, {
          status: "cancelled",
          cancel_requested: 1,
          finished_at: db.now(),
        })
      : db.requestCancel(job.id);
  db.addEvent(job.id, "warn", "Cancellation requested");
  bus.publish(job.id);
  res.json({ job: updated });
});

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Unknown API route" });
});

app.use((error, _req, res, _next) => {
  const status = error instanceof HttpError ? error.status : 500;
  if (status === 500) console.error("[api]", error);
  res.status(status).json({ error: error.message || "Internal server error" });
});

const server = app.listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`);
  console.log(
    `Google Sheets: ${config.sheetsConfigured ? "configured" : "NOT configured"}`,
  );
  worker.start();
});

async function shutdown(signal) {
  console.log(`\n${signal} received, shutting down...`);
  await worker.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

module.exports = app;
