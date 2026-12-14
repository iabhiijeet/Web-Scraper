const assert = require("node:assert/strict");
const { test } = require("node:test");
const { normalizeProfileUrl, unwrapGoogleRedirect } = require("../scraper");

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

test("unwraps classic google /url?q= redirects", () => {
  assert.equal(
    unwrapGoogleRedirect(
      "https://www.google.com/url?q=https%3A%2F%2Fwww.instagram.com%2Ffoodie_blog%2F&sa=U",
    ),
    "https://www.instagram.com/foodie_blog/",
  );
  // Opaque /goto tokens and direct links are left for the in-browser resolver.
  assert.equal(
    unwrapGoogleRedirect("https://www.google.com/goto?url=CAESabcdef"),
    null,
  );
  assert.equal(unwrapGoogleRedirect("https://www.instagram.com/foodie_blog/"), null);
});

test("rejects non-profile URLs", () => {
  for (const url of [
    "https://www.instagram.com/p/ABC123/",
    "https://www.instagram.com/reel/ABC123/",
    "https://www.instagram.com/explore/tags/food/",
    "https://www.instagram.com/popular/foodvlogers/",
    "https://www.instagram.com/accounts/login/",
    "https://example.com/foodie_blog",
    "not a url",
  ]) {
    assert.equal(normalizeProfileUrl(url), null, url);
  }
});
