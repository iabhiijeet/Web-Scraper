const { google } = require("googleapis");
const config = require("./config");

const SHEET_ID_RE = /^[A-Za-z0-9_-]{20,}$/;

let sheetsClient = null;

function getClient() {
  if (!sheetsClient) {
    const auth = new google.auth.GoogleAuth({
      keyFile: config.serviceAccountFile,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    sheetsClient = google.sheets({ version: "v4", auth });
  }
  return sheetsClient;
}

/**
 * Accepts a full Google Sheets URL, a URL without a protocol, or a raw
 * spreadsheet ID. Returns { spreadsheetId, gid } or null when invalid.
 */
function parseSheetRef(input) {
  if (typeof input !== "string") return null;
  const value = input.trim();
  if (!value) return null;

  if (SHEET_ID_RE.test(value)) {
    return { spreadsheetId: value, gid: null };
  }

  let url;
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }

  if (!/(^|\.)docs\.google\.com$/i.test(url.hostname)) return null;

  const match = url.pathname.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  if (!match || !SHEET_ID_RE.test(match[1])) return null;

  const hashGid = url.hash.match(/gid=(\d+)/);
  const gidRaw = url.searchParams.get("gid") || (hashGid ? hashGid[1] : null);
  const gid = gidRaw && /^\d+$/.test(gidRaw) ? Number(gidRaw) : null;

  return { spreadsheetId: match[1], gid };
}

function escapeSheetTitle(title) {
  return String(title || "Sheet1").replace(/'/g, "''");
}

/** Inverse of escapeSheetTitle for ranges like `'Bob''s tab'!A1`. */
function sheetTitleFromRange(range) {
  if (typeof range !== "string" || !range) return null;
  const match = range.match(/^'((?:[^']|'')+)'!/);
  if (match) return match[1].replace(/''/g, "'");
  const plain = range.match(/^([^!]+)!/);
  return plain ? plain[1] : null;
}

function describeSheetError(error, spreadsheetId) {
  const status = error?.code || error?.response?.status;
  const email = config.serviceAccountEmail || "the service account";
  if (status === 403 || status === 404) {
    return `Cannot access spreadsheet ${spreadsheetId}. Share it with ${email} as Editor, then try again.`;
  }
  return error?.message || "Could not access the Google Sheet";
}

/**
 * Looks up the sheet tab (from a gid) and returns an append range such as
 * `'My tab'!A1`. Also verifies that the service account can open the sheet.
 */
async function resolveSheetRange(spreadsheetId, gid = null) {
  if (!spreadsheetId) throw new Error("No spreadsheet ID was provided");

  let response;
  try {
    response = await getClient().spreadsheets.get({
      spreadsheetId,
      fields: "sheets.properties(sheetId,title)",
    });
  } catch (error) {
    throw new Error(describeSheetError(error, spreadsheetId));
  }

  const sheets = (response.data.sheets || [])
    .map((sheet) => sheet.properties)
    .filter((properties) => properties && properties.title);
  if (!sheets.length) {
    throw new Error(`Spreadsheet ${spreadsheetId} has no tabs to write to`);
  }

  const target =
    gid === null || gid === undefined
      ? sheets[0]
      : sheets.find((properties) => properties.sheetId === gid);

  if (!target) {
    throw new Error(
      `The tab in that link no longer exists. Paste the spreadsheet link again.`,
    );
  }

  return `'${escapeSheetTitle(target.title)}'!A1`;
}

/**
 * Append many profiles in a single Sheets API call.
 * Rows keep the original 4-column layout: URL, username, followers, email.
 */
async function appendRows(rows, options = {}) {
  if (!rows.length) return { appended: 0 };

  const spreadsheetId = options.spreadsheetId || config.sheetId;
  const range = options.range || config.sheetRange;
  if (!spreadsheetId) throw new Error("No Google Sheet was selected for this job");

  const values = rows.map((row) => [
    row.url || "",
    row.username || "",
    row.followers || "",
    row.email || "",
  ]);

  try {
    await getClient().spreadsheets.values.append({
      spreadsheetId,
      range,
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values },
    });
  } catch (error) {
    throw new Error(describeSheetError(error, spreadsheetId));
  }

  return { appended: rows.length };
}

module.exports = {
  appendRows,
  getClient,
  parseSheetRef,
  resolveSheetRange,
  sheetTitleFromRange,
};
