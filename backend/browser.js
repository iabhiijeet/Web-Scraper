const puppeteer = require("puppeteer");
const config = require("./config");

let browserPromise = null;

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = puppeteer
      .launch({
        headless: config.headless,
        executablePath: config.executablePath,
        userDataDir: config.userDataDir,
        defaultViewport: config.headless
          ? { width: 1440, height: 900 }
          : null,
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-blink-features=AutomationControlled",
        ],
        protocolTimeout: 120_000,
      })
      .catch((error) => {
        browserPromise = null;
        throw error;
      });
  }
  return browserPromise;
}

async function closeBrowser() {
  if (!browserPromise) return;
  const pending = browserPromise;
  browserPromise = null;
  try {
    const browser = await pending;
    await browser.close();
  } catch (error) {
    console.error("[browser] close failed:", error.message);
  }
}

module.exports = { getBrowser, closeBrowser };
