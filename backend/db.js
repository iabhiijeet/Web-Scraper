const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const config = require("./config");

fs.mkdirSync(config.dataDir, { recursive: true });

const db = new DatabaseSync(config.dbPath);
db.exec("PRAGMA foreign_keys = ON");
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA busy_timeout = 5000");

db.exec(`
  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    keyword TEXT NOT NULL,
    pages INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled')),
    progress INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    results_count INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    sheet_id TEXT,
    sheet_gid INTEGER,
    sheet_range TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_jobs_queue ON jobs(status, created_at);

  CREATE TABLE IF NOT EXISTS results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    username TEXT,
    display_name TEXT,
    followers TEXT,
    email TEXT,
    bio TEXT,
    status TEXT NOT NULL CHECK (status IN ('ok','error','skipped')),
    source TEXT NOT NULL DEFAULT 'live',
    synced INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(job_id, url)
  );
  CREATE INDEX IF NOT EXISTS idx_results_job ON results(job_id, id);

  CREATE TABLE IF NOT EXISTS profiles (
    url TEXT PRIMARY KEY,
    username TEXT,
    display_name TEXT,
    followers TEXT,
    email TEXT,
    bio TEXT,
    scraped_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sheet_writes (
    sheet_id TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL,
    written_at TEXT NOT NULL,
    PRIMARY KEY (sheet_id, url)
  );

  CREATE TABLE IF NOT EXISTS job_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    level TEXT NOT NULL DEFAULT 'info',
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_events_job ON job_events(job_id, id);
`);

function tableInfo(table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

function ensureColumn(table, name, definition) {
  if (tableInfo(table).some((column) => column.name === name)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
}

// Migrate databases created before jobs could target their own spreadsheet.
ensureColumn("jobs", "sheet_id", "TEXT");
ensureColumn("jobs", "sheet_gid", "INTEGER");
ensureColumn("jobs", "sheet_range", "TEXT");

// sheet_writes used to be keyed by URL only, which would block the same
// profile from being written to a second user's sheet. Rebuild it with a
// (sheet_id, url) primary key, preserving old rows for the configured sheet.
const writeColumns = tableInfo("sheet_writes");
const hasSheetId = writeColumns.some((column) => column.name === "sheet_id");
const urlColumn = writeColumns.find((column) => column.name === "url");
if (!hasSheetId || !urlColumn || urlColumn.pk !== 2) {
  db.exec(`
    ALTER TABLE sheet_writes RENAME TO sheet_writes_legacy;
    CREATE TABLE sheet_writes (
      sheet_id TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL,
      written_at TEXT NOT NULL,
      PRIMARY KEY (sheet_id, url)
    );
    INSERT INTO sheet_writes (sheet_id, url, written_at)
      SELECT '${config.sheetId.replace(/'/g, "''")}', url, written_at
      FROM sheet_writes_legacy;
    DROP TABLE sheet_writes_legacy;
  `);
}

const now = () => new Date().toISOString();

function transaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function createJob({ keyword, pages, sheetId = null, sheetGid = null, sheetRange = null }) {
  const job = {
    id: randomUUID(),
    keyword,
    pages,
    status: "queued",
    sheet_id: sheetId,
    sheet_gid: sheetGid,
    sheet_range: sheetRange,
    created_at: now(),
  };
  db.prepare(
    `INSERT INTO jobs
      (id, keyword, pages, status, sheet_id, sheet_gid, sheet_range, created_at)
     VALUES
      (@id, @keyword, @pages, @status, @sheet_id, @sheet_gid, @sheet_range, @created_at)`,
  ).run(job);
  addEvent(job.id, "info", `Job queued: "${keyword}" (${pages} Google pages)`);
  if (sheetId) addEvent(job.id, "info", `Results will be written to spreadsheet ${sheetId}`);
  return getJob(job.id);
}

function listJobs(limit = 50) {
  return db
    .prepare("SELECT * FROM jobs ORDER BY created_at DESC, rowid DESC LIMIT ?")
    .all(Math.min(Math.max(1, Number(limit) || 50), 200));
}

function getJob(id) {
  return db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) || null;
}

const jobPatchKeys = new Set([
  "status",
  "progress",
  "total",
  "results_count",
  "error",
  "cancel_requested",
  "started_at",
  "finished_at",
]);

function updateJob(id, patch) {
  const entries = Object.entries(patch).filter(([key]) => jobPatchKeys.has(key));
  if (entries.length === 0) return getJob(id);
  const assignments = entries.map(([key]) => `${key} = @${key}`).join(", ");
  db.prepare(`UPDATE jobs SET ${assignments} WHERE id = @id`).run({
    id,
    ...Object.fromEntries(entries),
  });
  return getJob(id);
}

function claimNextJob() {
  const next = db
    .prepare(
      "SELECT * FROM jobs WHERE status = 'queued' ORDER BY created_at, rowid LIMIT 1",
    )
    .get();
  if (!next) return null;
  return updateJob(next.id, { status: "running", started_at: now() });
}

function requestCancel(id) {
  return updateJob(id, { cancel_requested: 1 });
}

function isCancellationRequested(id) {
  const row = db.prepare("SELECT cancel_requested FROM jobs WHERE id = ?").get(id);
  return Boolean(row && row.cancel_requested);
}

function insertResult(jobId, result) {
  db.prepare(
    `INSERT INTO results
      (job_id, url, username, display_name, followers, email, bio, status, source, synced, error, created_at)
     VALUES
      (@job_id, @url, @username, @display_name, @followers, @email, @bio, @status, @source, @synced, @error, @created_at)
     ON CONFLICT(job_id, url) DO UPDATE SET
      username = excluded.username,
      display_name = excluded.display_name,
      followers = excluded.followers,
      email = excluded.email,
      bio = excluded.bio,
      status = excluded.status,
      source = excluded.source,
      error = excluded.error`,
  ).run({
    job_id: jobId,
    url: result.url,
    username: result.username || null,
    display_name: result.displayName || null,
    followers: result.followers || null,
    email: result.email || null,
    bio: result.bio || null,
    status: result.status || "ok",
    source: result.source || "live",
    synced: result.synced ? 1 : 0,
    error: result.error || null,
    created_at: now(),
  });
  db.prepare("UPDATE jobs SET results_count = (SELECT COUNT(*) FROM results WHERE job_id = ?) WHERE id = ?")
    .run(jobId, jobId);
}

function listResults(jobId) {
  return db
    .prepare("SELECT * FROM results WHERE job_id = ? ORDER BY id")
    .all(jobId);
}

function addEvent(jobId, level, message) {
  db.prepare(
    "INSERT INTO job_events (job_id, level, message, created_at) VALUES (?, ?, ?, ?)",
  ).run(jobId, level, String(message).slice(0, 1000), now());
}

function listEvents(jobId, limit = 100) {
  return db
    .prepare("SELECT * FROM job_events WHERE job_id = ? ORDER BY id DESC LIMIT ?")
    .all(jobId, Math.min(Math.max(1, Number(limit) || 100), 500));
}

function getProfile(url, ttlHours) {
  if (!ttlHours) return null;
  const cutoff = new Date(Date.now() - ttlHours * 3600_000).toISOString();
  return (
    db
      .prepare("SELECT * FROM profiles WHERE url = ? AND scraped_at >= ?")
      .get(url, cutoff) || null
  );
}

const upsertProfileStmt = db.prepare(
  `INSERT INTO profiles (url, username, display_name, followers, email, bio, scraped_at)
   VALUES (@url, @username, @display_name, @followers, @email, @bio, @scraped_at)
   ON CONFLICT(url) DO UPDATE SET
     username = excluded.username,
     display_name = excluded.display_name,
     followers = excluded.followers,
     email = excluded.email,
     bio = excluded.bio,
     scraped_at = excluded.scraped_at`,
);

function upsertProfile(result) {
  upsertProfileStmt.run({
    url: result.url,
    username: result.username || null,
    display_name: result.displayName || null,
    followers: result.followers || null,
    email: result.email || null,
    bio: result.bio || null,
    scraped_at: now(),
  });
}

function hasSheetWrite(sheetId, url) {
  return Boolean(
    db
      .prepare("SELECT 1 FROM sheet_writes WHERE sheet_id = ? AND url = ?")
      .get(sheetId || "", url),
  );
}

function markSheetWrites(sheetId, urls, jobId) {
  if (!urls.length) return;
  transaction(() => {
    const insert = db.prepare(
      "INSERT OR IGNORE INTO sheet_writes (sheet_id, url, written_at) VALUES (?, ?, ?)",
    );
    const stamp = now();
    for (const url of urls) insert.run(sheetId || "", url, stamp);

    if (jobId) {
      const update = db.prepare(
        `UPDATE results SET synced = 1 WHERE job_id = ? AND url IN (${urls
          .map(() => "?")
          .join(",")})`,
      );
      update.run(jobId, ...urls);
    }
  });
}

function getStats() {
  return {
    jobs: db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n,
    results: db.prepare("SELECT COUNT(*) AS n FROM results").get().n,
    profiles: db.prepare("SELECT COUNT(*) AS n FROM profiles").get().n,
    synced: db.prepare("SELECT COUNT(*) AS n FROM sheet_writes").get().n,
  };
}

module.exports = {
  db,
  now,
  createJob,
  listJobs,
  getJob,
  updateJob,
  claimNextJob,
  requestCancel,
  isCancellationRequested,
  insertResult,
  listResults,
  addEvent,
  listEvents,
  getProfile,
  upsertProfile,
  hasSheetWrite,
  markSheetWrites,
  getStats,
};
