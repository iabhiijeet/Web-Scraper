const { google } = require("googleapis");
const config = require("./config");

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
 * Append many profiles in a single Sheets API call.
 * Rows keep the original 4-column layout: URL, username, followers, email.
 */
async function appendRows(rows, options = {}) {
  if (!rows.length) return { appended: 0 };

  const spreadsheetId = options.spreadsheetId || config.sheetId;
  const range = options.range || config.sheetRange;
  if (!spreadsheetId) throw new Error("GOOGLE_SHEET_ID is not configured");

  const values = rows.map((row) => [
    row.url || "",
    row.username || "",
    row.followers || "",
    row.email || "",
  ]);

  await getClient().spreadsheets.values.append({
    spreadsheetId,
    range,
    valueInputOption: "USER_ENTERED",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values },
  });

  return { appended: rows.length };
}

module.exports = { appendRows, getClient };
