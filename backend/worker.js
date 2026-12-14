const config = require("./config");
const db = require("./db");
const bus = require("./bus");
const { runJob, CancelledError } = require("./jobs/runner");
const { closeBrowser } = require("./browser");

let timer = null;
let active = false;
let stopped = false;

function emit(jobId, level, message) {
  if (message !== undefined) db.addEvent(jobId, level, message);
  bus.publish(jobId);
}

async function execute(job) {
  const log = (level, message) => emit(job.id, level, message);

  try {
    await runJob(job, {
      log,
      progress: (patch) => {
        db.updateJob(job.id, patch);
        bus.publish(job.id);
      },
      isCancelled: () => db.isCancellationRequested(job.id),
    });

    if (db.isCancellationRequested(job.id)) {
      db.updateJob(job.id, {
        status: "cancelled",
        finished_at: db.now(),
      });
      log("warn", "Job cancelled by user");
    } else {
      db.updateJob(job.id, {
        status: "completed",
        progress: 100,
        finished_at: db.now(),
      });
    }
  } catch (error) {
    const cancelled = error instanceof CancelledError;
    db.updateJob(job.id, {
      status: cancelled ? "cancelled" : "failed",
      error: cancelled ? null : error.message,
      finished_at: db.now(),
    });
    log(cancelled ? "warn" : "error", cancelled ? "Job cancelled" : error.message);
  }

  bus.publish(job.id);
}

async function tick() {
  if (active || stopped) return;
  active = true;
  try {
    const job = db.claimNextJob();
    if (job) await execute(job);
  } catch (error) {
    console.error("[worker] unexpected error:", error);
  } finally {
    active = false;
  }
}

function start() {
  if (!config.workerEnabled || timer) return;
  bus.publish("system");
  timer = setInterval(tick, config.pollIntervalMs);
  timer.unref?.();
  tick();
}

async function stop() {
  stopped = true;
  if (timer) clearInterval(timer);
  timer = null;
  await closeBrowser();
}

module.exports = { start, stop, tick };
