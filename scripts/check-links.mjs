import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITES_PATH = path.resolve(__dirname, "../src/data/donation-sites.json");

const REQUEST_TIMEOUT_MS = 15000;
const RETRY_DELAY_MS = 2000;
const CONCURRENCY = 5;
const HEAD_FALLBACK_STATUSES = new Set([400, 403, 405, 501]);

const REQUEST_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
};

function parseArgs(argv) {
  let jsonOutPath = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json" && argv[i + 1]) {
      jsonOutPath = argv[i + 1];
      i += 1;
    }
  }
  return { jsonOutPath };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatError(err) {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause;
  if (cause instanceof Error) {
    return `${err.message} (${cause.message})`;
  }
  return err.message;
}

async function fetchStatus(url, method) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method,
      redirect: "follow",
      headers: REQUEST_HEADERS,
      signal: controller.signal,
    });
    await res.body?.cancel();
    return { status: res.status, finalUrl: res.url, method };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function probeOnce(url) {
  try {
    const headResult = await fetchStatus(url, "HEAD");
    if (!HEAD_FALLBACK_STATUSES.has(headResult.status)) {
      return headResult;
    }
  } catch {
    // Fall back to GET when HEAD fails or is rejected by the server.
  }

  return fetchStatus(url, "GET");
}

function classifyStatus(status) {
  if (status >= 200 && status < 400) return "ok";
  if (status === 403 || status === 429) return "warning";
  return "broken";
}

async function checkUrl(url, countries) {
  let lastError = null;
  let result = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) {
      await sleep(RETRY_DELAY_MS);
    }

    try {
      const probe = await probeOnce(url);
      const classification = classifyStatus(probe.status);
      result = {
        url,
        countries,
        status: probe.status,
        method: probe.method,
        finalUrl: probe.finalUrl,
        classification,
        error: null,
        insecureHttp: url.startsWith("http://"),
      };

      if (probe.status < 500) {
        return result;
      }
    } catch (err) {
      lastError = formatError(err);
      result = {
        url,
        countries,
        status: null,
        method: null,
        finalUrl: null,
        classification: "broken",
        error: lastError,
        insecureHttp: url.startsWith("http://"),
      };
    }
  }

  return result;
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current]);
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    () => runWorker(),
  );
  await Promise.all(workers);
  return results;
}

async function main() {
  const { jsonOutPath } = parseArgs(process.argv.slice(2));
  const rawSites = await fs.readFile(SITES_PATH, "utf8");
  const sites = JSON.parse(rawSites);

  const groupedByUrl = new Map();
  for (const [country, url] of Object.entries(sites)) {
    const existing = groupedByUrl.get(url) ?? [];
    existing.push(country);
    groupedByUrl.set(url, existing);
  }

  const uniqueTargets = Array.from(groupedByUrl.entries());
  const results = await runWithConcurrency(
    uniqueTargets,
    CONCURRENCY,
    ([url, countries]) => checkUrl(url, countries),
  );

  const ok = results.filter((r) => r.classification === "ok");
  const warnings = results.filter((r) => r.classification === "warning");
  const broken = results.filter((r) => r.classification === "broken");
  const insecureHttp = results.filter((r) => r.insecureHttp);

  const report = {
    checkedAt: new Date().toISOString(),
    total: results.length,
    ok,
    warnings,
    broken,
    insecureHttp,
  };

  if (jsonOutPath) {
    await fs.writeFile(
      path.resolve(process.cwd(), jsonOutPath),
      `${JSON.stringify(report, null, 2)}\n`,
      "utf8",
    );
  }

  console.log(
    `Checked ${report.total} unique URL(s): ${ok.length} ok, ${warnings.length} warning(s), ${broken.length} broken, ${insecureHttp.length} plain HTTP.`,
  );

  for (const item of warnings) {
    console.warn(
      `WARN [${item.countries.join(", ")}] ${item.url} -> HTTP ${item.status} (${item.method})`,
    );
  }

  for (const item of broken) {
    const detail = item.status !== null ? `HTTP ${item.status}` : item.error;
    console.error(
      `BROKEN [${item.countries.join(", ")}] ${item.url} -> ${detail}`,
    );
  }

  for (const item of insecureHttp) {
    console.info(
      `INFO [${item.countries.join(", ")}] ${item.url} uses plain HTTP`,
    );
  }

  if (broken.length > 0) {
    process.exitCode = 1;
  }
}

await main();
