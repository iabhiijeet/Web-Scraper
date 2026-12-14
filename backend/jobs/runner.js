const config = require("../config");
const db = require("../db");
const { appendRows } = require("../sheets");
const {
  searchProfiles,
  openSessionPage,
  scrapeProfile,
  delay,
  jitter,
} = require("../scraper");

class CancelledError extends Error {
  constructor() {
    super("Job cancelled");
    this.name = "CancelledError";
  }
}

function fromProfileRow(row) {
  return {
    url: row.url,
    username: row.username,
    displayName: row.display_name,
    followers: row.followers,
    email: row.email,
    bio: row.bio,
    status: "ok",
  };
}

async function runJob(job, { log, progress, isCancelled }) {
  const failFast = () => {
    if (isCancelled()) throw new CancelledError();
  };

  log("info", `Starting "${job.keyword}" across ${job.pages} Google page(s)`);

  const urls = await searchProfiles({
    keyword: job.keyword,
    pages: job.pages,
    log,
    shouldStop: isCancelled,
  });
  failFast();

  progress({ total: urls.length, progress: 0 });
  log("info", `Discovered ${urls.length} unique Instagram profile(s)`);

  if (!urls.length) {
    log("warn", "No profiles found; try a broader keyword");
    return { processed: 0 };
  }

  const { page, loggedIn } = await openSessionPage();
  log(
    loggedIn ? "info" : "warn",
    loggedIn
      ? "Instagram session ready"
      : "IG_USERNAME/IG_PASSWORD not set; scraping public profiles only",
  );

  const sheetEnabled = config.sheetsConfigured;
  if (!sheetEnabled) {
    log("warn", "Google Sheets is not configured; results stay in local history");
  }

  let pendingRows = [];
  let processed = 0;

  async function flushRows() {
    if (!pendingRows.length) return;
    const batch = pendingRows;
    pendingRows = [];

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        await appendRows(batch);
        db.markSheetWrites(
          batch.map((row) => row.url),
          job.id,
        );
        log("success", `Synced ${batch.length} row(s) to Google Sheets`);
        return;
      } catch (error) {
        log("warn", `Sheets sync attempt ${attempt}/3 failed: ${error.message}`);
        if (attempt < 3) await delay(500 * attempt);
      }
    }

    // Keep them pending for the next run instead of hammering the API.
    pendingRows = batch.concat(pendingRows);
    log("error", `${batch.length} row(s) will be retried on a future run`);
  }

  try {
    for (const [index, url] of urls.entries()) {
      failFast();

      let result;
      const cached = db.getProfile(url, config.cacheTtlHours);
      if (cached) {
        result = { ...fromProfileRow(cached), source: "cache" };
        log("info", `[${index + 1}/${urls.length}] cache hit: @${result.username}`);
      } else {
        try {
          result = await scrapeProfile(page, url);
          result.source = "live";
          db.upsertProfile(result);
          log(
            "info",
            `[${index + 1}/${urls.length}] @${result.username} — ${result.followers} followers`,
          );
        } catch (error) {
          result = {
            url,
            username: url.split("/").filter(Boolean).pop() || "unknown",
            displayName: null,
            followers: null,
            email: null,
            bio: null,
            status: "error",
            source: "live",
            error: error.message,
          };
          log("warn", `[${index + 1}/${urls.length}] failed: ${error.message}`);
        }
      }

      db.insertResult(job.id, result);
      processed += 1;
      progress({
        progress: Math.round(((index + 1) / urls.length) * 100),
      });

      if (
        sheetEnabled &&
        result.status === "ok" &&
        !db.hasSheetWrite(url)
      ) {
        pendingRows.push(result);
        if (pendingRows.length >= config.sheetBatchSize) await flushRows();
      }

      failFast();
      if (index < urls.length - 1) await delay(jitter(500, 1200));
    }

    if (sheetEnabled) await flushRows();
  } finally {
    await page.close().catch(() => {});
  }

  log("success", `Processed ${processed} profile(s)`);
  return { processed };
}

module.exports = { runJob, CancelledError };
