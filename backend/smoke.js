// Verifies that the dashboard and API are connected through the /api proxy.
// Run it while `npm run dev` is up: npm run smoke
// Override the dashboard origin with WEB_ORIGIN if it is not on 3100.

const origin = (process.env.WEB_ORIGIN || "http://127.0.0.1:3100").replace(/\/$/, "");

async function check(label, path, init, expectedStatus, validate) {
  const response = await fetch(`${origin}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    signal: AbortSignal.timeout(10_000),
  });
  const body = await response.json().catch(() => ({}));
  if (response.status !== expectedStatus) {
    throw new Error(
      `${label}: expected ${expectedStatus}, got ${response.status} ${JSON.stringify(body)}`,
    );
  }
  validate?.(body);
  console.log(`  ok  ${label}`);
}

async function main() {
  console.log(`Checking frontend -> backend connection via ${origin}`);
  await check("health through proxy", "/api/health", undefined, 200, (body) => {
    if (body.ok !== true) throw new Error("health response has ok !== true");
  });
  await check("config through proxy", "/api/config", undefined, 200, (body) => {
    if (!body.config) throw new Error("config response is missing config");
  });
  await check("job list through proxy", "/api/jobs", undefined, 200, (body) => {
    if (!Array.isArray(body.jobs)) throw new Error("jobs response is missing jobs[]");
  });
  // Invalid input is rejected by the API: proves POST bodies reach it, without
  // actually queueing a scrape job.
  await check(
    "POST forwarding and validation",
    "/api/jobs",
    { method: "POST", body: JSON.stringify({ keyword: "x" }) },
    400,
  );
  console.log("Frontend and backend are connected.");
}

main().catch((error) => {
  console.error(`Smoke check failed: ${error.message}`);
  process.exitCode = 1;
});
