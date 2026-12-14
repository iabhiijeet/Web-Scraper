const assert = require("node:assert/strict");
const { test } = require("node:test");
const { normalizeProfileUrl } = require("../server/scraper");

test("normalizes Instagram profile URLs", () => {
  assert.equal(
    normalizeProfileUrl("https://www.instagram.com/foodie_blog/?utm=google"),
    "https://www.instagram.com/foodie_blog/",
  );
  assert.equal(
    normalizeProfileUrl("http://instagram.com/abc.def/"),
    "https://www.instagram.com/abc.def/",
  );
});

test("rejects non-profile URLs", () => {
  for (const url of [
    "https://www.instagram.com/p/ABC123/",
    "https://www.instagram.com/reel/ABC123/",
    "https://www.instagram.com/explore/tags/food/",
    "https://www.instagram.com/accounts/login/",
    "https://example.com/foodie_blog",
    "not a url",
  ]) {
    assert.equal(normalizeProfileUrl(url), null, url);
  }
});
