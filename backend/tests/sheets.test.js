const assert = require("node:assert/strict");
const { test } = require("node:test");
const { parseSheetRef, sheetTitleFromRange } = require("../sheets");

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";

test("parses a full Google Sheets link with a tab", () => {
  assert.deepEqual(
    parseSheetRef(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=123#gid=123`),
    { spreadsheetId: ID, gid: 123 },
  );
});

test("parses a link without a protocol", () => {
  assert.deepEqual(
    parseSheetRef(`docs.google.com/spreadsheets/d/${ID}/edit`),
    { spreadsheetId: ID, gid: null },
  );
});

test("parses a raw spreadsheet ID", () => {
  assert.deepEqual(parseSheetRef(`  ${ID}  `), {
    spreadsheetId: ID,
    gid: null,
  });
});

test("extracts the tab title from a resolved range", () => {
  assert.equal(sheetTitleFromRange("'Sheet1'!A1"), "Sheet1");
  assert.equal(sheetTitleFromRange("'Bob''s Leads'!A1"), "Bob's Leads");
  assert.equal(sheetTitleFromRange("Sheet1!A1"), "Sheet1");
  assert.equal(sheetTitleFromRange(""), null);
  assert.equal(sheetTitleFromRange(null), null);
});

test("rejects invalid or non-sheet links", () => {
  for (const value of [
    "",
    "not a sheet",
    "not-a-sheet",
    "https://example.com/spreadsheets/d/abc",
    "https://docs.google.com/document/d/abc/edit",
    null,
  ]) {
    assert.equal(parseSheetRef(value), null, String(value));
  }
});
