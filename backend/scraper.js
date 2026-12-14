const config = require("./config");
const { getBrowser } = require("./browser");

const RESERVED_PATHS = new Set([
  "p", "reel", "reels", "explore", "tags", "popular", "accounts", "about", "tv",
  "stories", "direct", "oembed", "embed", "challenge", "api", "help",
  "legal", "privacy", "terms", "login", "signup", "web", "static",
]);

// Puppeteer's default headless UA contains "HeadlessChrome", which Google
// immediately bot-walls (/sorry/ "unusual traffic"). Set a plain desktop UA
// on every page (launch-level userAgent is ignored by this Puppeteer version).
const DESKTOP_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.7204.157 Safari/537.36";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const jitter = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

function normalizeProfileUrl(rawUrl) {
  try {
    const url = new URL(rawUrl, "https://www.google.com");
    if (!/(^|\.)instagram\.com$/i.test(url.hostname)) return null;

    const segments = url.pathname
      .split("/")
      .filter(Boolean)
      .map((segment) => {
        try {
          return decodeURIComponent(segment);
        } catch {
          return segment;
        }
      });

    if (!segments.length) return null;
    const username = segments[0];
    if (RESERVED_PATHS.has(username.toLowerCase())) return null;
    if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) return null;

    return `https://www.instagram.com/${username}/`;
  } catch {
    return null;
  }
}

/**
 * Classic Google result links wrap the destination as /url?q=<encoded URL>.
 * Returns the unwrapped URL, or null for direct links and opaque
 * /goto?url=<token> links (those can only be resolved by following them).
 */
function unwrapGoogleRedirect(rawUrl) {
  try {
    const url = new URL(rawUrl, "https://www.google.com");
    if (!/(^|\.)google\.com$/i.test(url.hostname)) return null;
    const target = url.searchParams.get("q") || url.searchParams.get("url");
    return target && /^https?:\/\//i.test(target) ? target : null;
  } catch {
    return null;
  }
}

/**
 * Resolves one search-result href to a normalized Instagram profile URL.
 * Google now serves opaque google.com/goto?url=<token> links whose target
 * only resolves inside the browser session, so follow the redirect and
 * capture the Instagram URL via request interception (no profile load).
 * Each token is resolved in a fresh page: tokens stop resolving after the
 * search page navigates away, so reusing the results page loses all but
 * the first link.
 */
async function resolveProfileUrl(browser, href) {
  const direct = normalizeProfileUrl(unwrapGoogleRedirect(href) || href);
  if (direct) return direct;

  let gotoUrl;
  try {
    gotoUrl = new URL(href, "https://www.google.com");
  } catch {
    return null;
  }
  if (
    !/(^|\.)google\.com$/i.test(gotoUrl.hostname) ||
    !gotoUrl.pathname.startsWith("/goto")
  ) {
    return null;
  }

  const page = await browser.newPage();
  let result = null;
  try {
    await page.setUserAgent(DESKTOP_UA);
    let resolved = null;
    let signalResolved;
    const igPromise = new Promise((resolve) => {
      signalResolved = resolve;
    });
    const onRequest = (request) => {
      const requestUrl = request.url();
      let hostname = "";
      try {
        hostname = new URL(requestUrl).hostname;
      } catch {
        // Ignore malformed request URLs.
      }
      if (request.isNavigationRequest() && /(^|\.)instagram\.com$/i.test(hostname)) {
        resolved = requestUrl;
        signalResolved(requestUrl);
        request.abort().catch(() => {});
      } else {
        request.continue().catch(() => {});
      }
    };

    await page.setRequestInterception(true);
    page.on("request", onRequest);
    try {
      // Don't await the navigation itself: aborting the Instagram request
      // (and interstitial/JS redirects) can stall domcontentloaded. Race the
      // captured Instagram request against the navigation settling.
      const navigation = page
        .goto(gotoUrl.href, { waitUntil: "domcontentloaded", timeout: 15_000 })
        .catch(() => null);
      await Promise.race([igPromise, navigation, delay(10_000)]);
    } finally {
      page.off("request", onRequest);
      await page.setRequestInterception(false).catch(() => {});
    }
    result = resolved
      ? normalizeProfileUrl(resolved)
      : normalizeProfileUrl(page.url());
  } catch {
    result = null;
  } finally {
    await page.close().catch(() => {});
  }
  return result;
}

async function searchProfiles({ keyword, pages, log, shouldStop }) {
  const browser = await getBrowser();
  const starts = Array.from({ length: pages }, (_, index) => index * 10);
  const found = new Set();
  let cursor = 0;
  let blocked = false;

  async function worker(workerId) {
    while (!shouldStop() && cursor < starts.length) {
      const start = starts[cursor++];
      const page = await browser.newPage();
      try {
        await page.setUserAgent(DESKTOP_UA);
        // udm=14 = web results only; the default all-results page mostly
        // surfaces reels/videos, whose URLs are not scrapable profiles.
        const url = `https://www.google.com/search?q=${encodeURIComponent(
          keyword,
        )}&start=${start}&udm=14`;

        // Google's results page is flaky under automation: sometimes the
        // first load renders no result links at all. Load once, and retry
        // an empty page once before giving up on it.
        async function collectHrefs() {
          await page.goto(url, {
            waitUntil: "domcontentloaded",
            timeout: 25_000,
          });

          const landed = page.url();
          if (landed.includes("/sorry/") || landed.includes("consent.google")) {
            blocked = true;
            throw new Error(
              "Google blocked automated search (bot check / unusual traffic). " +
                "Wait a while and retry, run with HEADLESS=false and solve the check once, or use another network/IP.",
            );
          }

          // Results may render after domcontentloaded; don't scrape an empty DOM.
          await page.waitForSelector("a h3", { timeout: 15_000 }).catch(() => null);

          let links = await page.evaluate(() =>
            Array.from(document.querySelectorAll("a h3"))
              .map((heading) => heading.closest("a")?.href)
              .filter(Boolean),
          );
          if (!links.length) {
            // Layout fallback: result anchors without an <h3> wrapper.
            links = await page.evaluate(() =>
              Array.from(
                document.querySelectorAll(
                  'a[href*="/goto?url="], a[href*="instagram.com"]',
                ),
              )
                .map((anchor) => anchor.href)
                .filter(Boolean),
            );
          }
          return [...new Set(links)];
        }

        let hrefs = await collectHrefs();
        if (!hrefs.length) {
          log("warn", "[discovery] no result links on first load; retrying page");
          await delay(jitter(1_000, 2_000));
          hrefs = await collectHrefs();
        }
        log("info", `[discovery] page ${workerId + 1}: ${hrefs.length} result link(s)`);

        let added = 0;
        for (const href of hrefs) {
          const profile = await resolveProfileUrl(browser, href);
          if (profile && !found.has(profile)) {
            found.add(profile);
            added += 1;
          }
          if (cursor < starts.length || added) await delay(jitter(150, 400));
        }
        log("info", `[discovery] page ${workerId + 1}: ${added} new profile(s)`);
      } catch (error) {
        log("warn", `[discovery] page failed: ${error.message}`);
      } finally {
        await page.close().catch(() => {});
      }

      if (cursor < starts.length) await delay(jitter(700, 1500));
    }
  }

  const workers = Math.min(config.searchConcurrency, starts.length);
  await Promise.all(Array.from({ length: workers }, (_, index) => worker(index)));

  if (blocked && !found.size) {
    throw new Error(
      "Google blocked automated search (bot check / unusual traffic), so no profiles could be discovered. " +
        "Wait a while and retry, run with HEADLESS=false and solve the check once, or use another network/IP.",
    );
  }
  return Array.from(found);
}

async function openSessionPage() {
  const browser = await getBrowser();
  const page = await browser.newPage();
  await page.setUserAgent(DESKTOP_UA);
  page.setDefaultNavigationTimeout(config.profileTimeoutMs);

  if (!config.username || !config.password) return { page, loggedIn: false };

  await page.goto("https://www.instagram.com/accounts/login/", {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });

  const hasForm = Boolean(await page.$("input[name='username']"));
  if (!hasForm) return { page, loggedIn: true };

  await page.type("input[name='username']", config.username, { delay: 15 });
  await page.type("input[name='password']", config.password, { delay: 15 });

  const submit =
    (await page.$("button[type='submit']")) ||
    (await page.$("button")) ||
    (await page.$("[role='button']"));
  await Promise.all([
    submit?.click().catch(() => null),
    page
      .waitForNavigation({ waitUntil: "domcontentloaded", timeout: 30_000 })
      .catch(() => null),
  ]);

  return { page, loggedIn: true };
}

async function scrapeProfile(page, url) {
  await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: config.profileTimeoutMs,
  });
  await page
    .waitForSelector("header, main", { timeout: config.profileTimeoutMs })
    .catch(() => null);

  const data = await page.evaluate(() => {
    const clean = (value) => (value || "").replace(/\s+/g, " ").trim();
    const header = document.querySelector("header");
    const headerText = clean(header?.innerText || document.body?.innerText || "");
    const followersLink = document.querySelector('a[href*="/followers/"]');

    let followers = clean(
      followersLink?.innerText || followersLink?.getAttribute("title") || "",
    );
    if (!followers) {
      const statSpans = Array.from(
        document.querySelectorAll("header section ul li span[title]"),
      );
      followers = clean(
        statSpans[1]?.getAttribute("title") || statSpans[1]?.innerText || "",
      );
    }
    if (!followers) {
      const match = headerText.match(/([\d.,]+\s*[KMB]?)\s+followers/i);
      followers = match ? match[1] : "";
    }

    const meta = clean(
      document.querySelector('meta[name="description"]')?.getAttribute("content") ||
        "",
    );
    const title = clean(document.title || "");
    const displayName = clean(
      document.querySelector("header h2")?.innerText ||
        title.split(" • ")[0] ||
        "",
    );

    let bio = clean(document.querySelector("header section div.-vDIg")?.innerText || "");
    if (!bio && meta) bio = meta;
    if (!bio && headerText) {
      bio = headerText
        .split("\n")
        .filter((line) => !/follower|following|posts|message/i.test(line))
        .slice(0, 3)
        .join(" ");
    }

    const emailMatch = `${bio} ${meta} ${headerText}`.match(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
    );

    return {
      username: decodeURIComponent(location.pathname.replace(/\//g, "")),
      displayName,
      followers: followers || "Not found",
      email: emailMatch ? emailMatch[0] : "Not found",
      bio: bio.slice(0, 500),
    };
  });

  return { url, ...data, status: "ok" };
}

module.exports = {
  normalizeProfileUrl,
  unwrapGoogleRedirect,
  searchProfiles,
  openSessionPage,
  scrapeProfile,
  delay,
  jitter,
};
