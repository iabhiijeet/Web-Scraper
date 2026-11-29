const config = require("./config");
const { getBrowser } = require("./browser");

const RESERVED_PATHS = new Set([
  "p", "reel", "reels", "explore", "tags", "accounts", "about", "tv",
  "stories", "direct", "oembed", "embed", "challenge", "api", "help",
  "legal", "privacy", "terms", "login", "signup", "web", "static",
]);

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

async function searchProfiles({ keyword, pages, log, shouldStop }) {
  const browser = await getBrowser();
  const starts = Array.from({ length: pages }, (_, index) => index * 10);
  const found = new Set();
  let cursor = 0;

  async function worker(workerId) {
    while (!shouldStop() && cursor < starts.length) {
      const start = starts[cursor++];
      const page = await browser.newPage();
      try {
        const url = `https://www.google.com/search?q=${encodeURIComponent(
          keyword,
        )}&start=${start}`;
        await page.goto(url, {
          waitUntil: "domcontentloaded",
          timeout: 25_000,
        });
        const hrefs = await page.evaluate(() =>
          Array.from(document.querySelectorAll("a h3"))
            .map((heading) => heading.closest("a")?.href)
            .filter(Boolean),
        );

        let added = 0;
        for (const href of hrefs) {
          const profile = normalizeProfileUrl(href);
          if (profile && !found.has(profile)) {
            found.add(profile);
            added += 1;
          }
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
  return Array.from(found);
}

async function openSessionPage() {
  const browser = await getBrowser();
  const page = await browser.newPage();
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
  searchProfiles,
  openSessionPage,
  scrapeProfile,
  delay,
  jitter,
};
