const path = require("node:path");
const fs = require("node:fs");

// Load the root .env no matter which directory the backend is started from.
// A backend/.env, when present, can override individual values.
const projectRoot = path.resolve(__dirname, "..");
require("dotenv").config({ path: path.join(projectRoot, ".env"), quiet: true });
require("dotenv").config({
  path: path.join(__dirname, ".env"),
  override: true,
  quiet: true,
});

function intEnv(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function boolEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return !["0", "false", "no", "off"].includes(raw.toLowerCase());
}

const dataDir = path.resolve(projectRoot, process.env.DATA_DIR || "data");
const serviceAccountFile = path.resolve(
  projectRoot,
  process.env.GOOGLE_SERVICE_ACCOUNT_FILE ||
    "./influencers-scrapping-7736411836f7.json",
);
const credentialsConfigured = fs.existsSync(serviceAccountFile);

let serviceAccountEmail = null;
if (credentialsConfigured) {
  try {
    const credentials = JSON.parse(fs.readFileSync(serviceAccountFile, "utf8"));
    serviceAccountEmail = credentials.client_email || null;
  } catch {
    serviceAccountEmail = null;
  }
}
const userDataDir = process.env.IG_USER_DATA_DIR
  ? path.resolve(projectRoot, process.env.IG_USER_DATA_DIR)
  : undefined;
const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH ||
  process.env.ExecutablePath ||
  undefined;

const config = {
  projectRoot,
  dataDir,
  dbPath: path.join(dataDir, "scraper.db"),
  serviceAccountFile,
  credentialsConfigured,
  serviceAccountEmail,
  userDataDir,
  executablePath,
  sheetId: process.env.GOOGLE_SHEET_ID || "",
  sheetRange: process.env.GOOGLE_SHEET_RANGE || "Sheet1!A1",
  username: process.env.IG_USERNAME || "",
  password: process.env.IG_PASSWORD || "",
  headless: boolEnv("HEADLESS", true),
  workerEnabled: boolEnv("WORKER_ENABLED", true),
  port: intEnv("API_PORT", intEnv("PORT", 4000, 1, 65535), 1, 65535),
  defaultPages: intEnv("DEFAULT_PAGES", 5, 1, 10),
  maxPages: intEnv("MAX_PAGES", 10, 1, 20),
  searchConcurrency: intEnv("SEARCH_CONCURRENCY", 2, 1, 5),
  profileTimeoutMs: intEnv("PROFILE_TIMEOUT_MS", 12000, 3000, 60000),
  sheetBatchSize: intEnv("SHEET_BATCH_SIZE", 20, 1, 100),
  cacheTtlHours: intEnv("CACHE_TTL_HOURS", 72, 0, 720),
  pollIntervalMs: intEnv("WORKER_POLL_MS", 500, 100, 5000),
  maxJobsPerMinute: intEnv("MAX_JOBS_PER_MINUTE", 10, 1, 120),
};

// Sheets are usable when the service account exists. Each job supplies its
// own spreadsheet ID; GOOGLE_SHEET_ID is only a fallback for CLI runs.
config.sheetsConfigured = credentialsConfigured;

module.exports = config;
