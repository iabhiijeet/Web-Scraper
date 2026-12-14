const express = require("express");
const config = require("./config");
const db = require("./db");
const bus = require("./bus");
const worker = require("./worker");
const { parseSheetRef, resolveSheetRange, sheetTitleFromRange } = require("./sheets");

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

  const rawSheet = typeof body?.sheetUrl === "string" ? body.sheetUrl.trim() : "";
  let sheet = null;
  if (rawSheet) {
    sheet = parseSheetRef(rawSheet);
    if (!sheet) {
      throw new HttpError(
        400,
        "Paste a valid Google Sheets link or spreadsheet ID (docs.google.com/spreadsheets/d/...)",
      );
    }
  } else if (config.sheetId) {
    // Backwards-compatible fallback: CLI / older clients can rely on .env.
    sheet = { spreadsheetId: config.sheetId, gid: null };
  } else {
    throw new HttpError(400, "Paste the Google Sheet link where results should be written");
  }

  return { keyword, pages, sheet };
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
      credentialsConfigured: config.credentialsConfigured,
      serviceAccountEmail: config.serviceAccountEmail,
      instagramConfigured: Boolean(config.username && config.password),
      defaultPages: config.defaultPages,
      maxPages: config.maxPages,
      cacheTtlHours: config.cacheTtlHours,
      workerEnabled: config.workerEnabled,
      stats: db.getStats(),
    },
  });
});

/**
 * Lets each user confirm their own Sheet link before queueing a scrape:
 * parses the link, then verifies the service account can open the sheet
 * and resolves which tab results would be appended to. No job is created.
 */
app.post("/api/sheets/verify", jobRateLimit, async (req, res, next) => {
  try {
    const rawSheet = typeof req.body?.sheetUrl === "string" ? req.body.sheetUrl.trim() : "";
    const sheet = rawSheet ? parseSheetRef(rawSheet) : null;
    if (!sheet) {
      throw new HttpError(
        400,
        "Paste a valid Google Sheets link or spreadsheet ID (docs.google.com/spreadsheets/d/...)",
      );
    }
    if (!config.credentialsConfigured) {
      throw new HttpError(
        400,
        "Google Sheets is not configured on the server. Add a service-account JSON file and set GOOGLE_SERVICE_ACCOUNT_FILE.",
      );
    }

    let sheetRange;
    try {
      sheetRange = await resolveSheetRange(sheet.spreadsheetId, sheet.gid);
    } catch (error) {
      throw new HttpError(400, error.message);
    }

    res.json({
      spreadsheetId: sheet.spreadsheetId,
      gid: sheet.gid,
      range: sheetRange,
      tab: sheetTitleFromRange(sheetRange),
      serviceAccountEmail: config.serviceAccountEmail,
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/jobs", jobRateLimit, async (req, res, next) => {
  try {
    const { keyword, pages, sheet } = validateJobInput(req.body);

    if (!config.credentialsConfigured) {
      throw new HttpError(
        400,
        "Google Sheets is not configured on the server. Add a service-account JSON file and set GOOGLE_SERVICE_ACCOUNT_FILE.",
      );
    }

    // Verifies access and resolves the tab behind the pasted link before
    // queueing, so permission problems fail immediately instead of mid-job.
    let sheetRange;
    try {
      sheetRange = await resolveSheetRange(sheet.spreadsheetId, sheet.gid);
    } catch (error) {
      throw new HttpError(400, error.message);
    }

    const job = db.createJob({
      keyword,
      pages,
      sheetId: sheet.spreadsheetId,
      sheetGid: sheet.gid,
      sheetRange,
    });
    bus.publish(job.id);
    res.status(201).json({ job });
  } catch (error) {
    next(error);
  }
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
