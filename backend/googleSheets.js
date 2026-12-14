// Backwards-compatible shim for the original single-row helper.
// New code should use server/sheets.js so rows can be appended in batches.
const { appendRows } = require("./server/sheets");

async function writeToSheet(sheetId, range, values) {
  await appendRows(
    [
      {
        url: values[0],
        username: values[1],
        followers: values[2],
        email: values[3],
      },
    ],
    { spreadsheetId: sheetId, range },
  );
}

module.exports = writeToSheet;
