const config = require("../server/config");
const db = require("../server/db");
const { runJob } = require("../server/jobs/runner");
const { closeBrowser } = require("../server/browser");

async function main() {
  const keyword =
    process.argv[2] || "India's best food bloggers site:instagram.com";
  const pages = Number(process.argv[3]) || config.defaultPages;

  if (pages < 1 || pages > config.maxPages) {
    throw new Error(`pages must be between 1 and ${config.maxPages}`);
  }

  const job = db.createJob({ keyword, pages });
  const log = (level, message) => {
    db.addEvent(job.id, level, message);
    console.log(`[${level}] ${message}`);
  };

  db.updateJob(job.id, { status: "running", started_at: db.now() });
  try {
    await runJob(job, {
      log,
      progress: (patch) => db.updateJob(job.id, patch),
      isCancelled: () => false,
    });
    db.updateJob(job.id, {
      status: "completed",
      progress: 100,
      finished_at: db.now(),
    });
  } catch (error) {
    db.updateJob(job.id, {
      status: "failed",
      error: error.message,
      finished_at: db.now(),
    });
    throw error;
  } finally {
    await closeBrowser();
  }

  console.log(`\nDone. Job ${job.id} — ${db.listResults(job.id).length} result(s).`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
