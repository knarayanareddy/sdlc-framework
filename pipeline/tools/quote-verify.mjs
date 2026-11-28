#!/usr/bin/env node
// quote-verify: Stage B (snapshot capture) + Stage C (substring quote verification)
// for Phase 01 research quarantine (v2-01 / R-04, R-05).
//
// Usage:
//   node pipeline/tools/quote-verify.mjs <extractsDir> <snapshotsDir> [--log <quote-verify.log>]
//     [--fetch] [--max-not-found-rate 0.20]
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const VALID_SOURCE_TYPES = new Set([
  "incumbent",
  "forum",
  "review",
  "repo",
  "regulation",
  "ux-guideline",
  "api-doc",
  "visual",
]);
const VALID_CONF = new Set(["H", "M", "L"]);
const ALLOWED_TOP_KEYS = new Set(["url", "accessed", "sourceType", "claims", "injectionSuspected"]);
const ALLOWED_CLAIM_KEYS = new Set(["claim", "quote", "confidence"]);
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;

function flagValue(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function sha256(str) {
  return crypto.createHash("sha256").update(str, "utf8").digest("hex");
}

export function normalizeText(str) {
  return String(str)
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function htmlToVisibleText(html) {
  return String(html)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function validateExtract(obj, file) {
  const errors = [];
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
    return [`${file}: root must be a JSON object`];
  }
  for (const k of Object.keys(obj)) {
    if (!ALLOWED_TOP_KEYS.has(k)) errors.push(`${file}: unknown key '${k}'`);
  }
  if (typeof obj.url !== "string") {
    errors.push(`${file}: url must be a string`);
  } else {
    try {
      const u = new URL(obj.url);
      if (u.protocol !== "http:" && u.protocol !== "https:") {
        errors.push(`${file}: url must use http or https protocol`);
      }
    } catch {
      errors.push(`${file}: invalid url '${obj.url}'`);
    }
  }
  if (typeof obj.accessed !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(obj.accessed)) {
    errors.push(`${file}: accessed must be YYYY-MM-DD`);
  }
  if (!VALID_SOURCE_TYPES.has(obj.sourceType)) {
    errors.push(`${file}: invalid sourceType '${obj.sourceType}'`);
  }
  if (typeof obj.injectionSuspected !== "boolean") {
    errors.push(`${file}: injectionSuspected must be boolean`);
  }
  if (!Array.isArray(obj.claims)) {
    errors.push(`${file}: claims must be an array`);
  } else {
    obj.claims.forEach((c, idx) => {
      if (typeof c !== "object" || c === null || Array.isArray(c)) {
        errors.push(`${file}: claims[${idx}] must be an object`);
        return;
      }
      for (const k of Object.keys(c)) {
        if (!ALLOWED_CLAIM_KEYS.has(k)) errors.push(`${file}: claims[${idx}] unknown key '${k}'`);
      }
      if (typeof c.claim !== "string" || c.claim.trim().length === 0 || c.claim.length > 200) {
        errors.push(`${file}: claims[${idx}].claim must be 1..200 chars`);
      }
      if (typeof c.quote !== "string" || c.quote.trim().length === 0 || c.quote.length > 300) {
        errors.push(`${file}: claims[${idx}].quote must be 1..300 chars`);
      }
      if (!VALID_CONF.has(c.confidence)) {
        errors.push(`${file}: claims[${idx}].confidence must be H, M, or L`);
      }
    });
  }
  return errors;
}

async function fetchSnapshot(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: { "user-agent": "sdlc-framework-quote-verify/2.0" },
    });
    if (!res.ok) return { ok: false, status: res.status };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > MAX_BODY_BYTES) {
      return { ok: false, status: res.status, error: "response exceeded 5MB cap" };
    }
    const contentType = res.headers.get("content-type") ?? "";
    const raw = buf.toString("utf8");
    const visible = /html/i.test(contentType) ? htmlToVisibleText(raw) : raw;
    return { ok: true, status: res.status, text: visible, bodyHash: sha256(visible) };
  } catch (err) {
    return { ok: false, status: 0, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const doFetch = argv.includes("--fetch");
  const logPath = flagValue(argv, "--log") ?? "docs/01-research/quote-verify.log";
  const maxNotFoundRate = Number(flagValue(argv, "--max-not-found-rate") ?? "0.20");
  const positional = argv.filter(
    (a, i) => !a.startsWith("--") && !(i > 0 && /^--(log|max-not-found-rate)$/.test(argv[i - 1]))
  );
  const extractsDir = positional[0] ?? "docs/01-research/extracts";
  const snapshotsDir = positional[1] ?? "docs/01-research/snapshots";

  if (!fs.existsSync(extractsDir)) {
    console.error(`extracts directory not found: ${extractsDir}`);
    process.exit(2);
  }
  if (!Number.isFinite(maxNotFoundRate) || maxNotFoundRate < 0 || maxNotFoundRate > 1) {
    console.error("--max-not-found-rate must be between 0 and 1");
    process.exit(2);
  }

  fs.mkdirSync(snapshotsDir, { recursive: true });
  const manifestPath = path.join(snapshotsDir, "manifest.json");
  let manifest = {};
  if (fs.existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch {
      manifest = {};
    }
  }

  const extractFiles = fs
    .readdirSync(extractsDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => path.join(extractsDir, f));

  if (extractFiles.length === 0) {
    console.error(`no extract .json files found in: ${extractsDir}`);
    process.exit(1);
  }

  const schemaProblems = [];
  const extracts = [];
  for (const file of extractFiles) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (err) {
      schemaProblems.push(`${file}: invalid JSON (${err.message})`);
      continue;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of items) {
      const errs = validateExtract(item, file);
      if (errs.length) schemaProblems.push(...errs);
      else extracts.push({ file, data: item });
    }
  }

  const results = [];
  const injectionAlerts = [];
  const verifiedDomains = new Set();
  let verifiedCount = 0;
  let notFoundCount = 0;
  let unreachableCount = 0;

  for (const { file, data } of extracts) {
    const urlHash = sha256(data.url);
    const snapFile = path.join(snapshotsDir, `${urlHash}.txt`);
    const domain = new URL(data.url).hostname.toLowerCase();

    if (data.injectionSuspected) {
      injectionAlerts.push({ url: data.url, file });
    }

    if (doFetch && !fs.existsSync(snapFile)) {
      const fetched = await fetchSnapshot(data.url);
      if (fetched.ok) {
        fs.writeFileSync(snapFile, fetched.text, "utf8");
        manifest[urlHash] = {
          url: data.url,
          status: fetched.status,
          bodyHash: fetched.bodyHash,
          fetchedAt: new Date().toISOString(),
        };
      } else {
        manifest[urlHash] = {
          url: data.url,
          status: fetched.status,
          error: fetched.error ?? `HTTP ${fetched.status}`,
          fetchedAt: new Date().toISOString(),
        };
      }
    }

    const snapExists = fs.existsSync(snapFile);
    const normSnap = snapExists ? normalizeText(fs.readFileSync(snapFile, "utf8")) : "";

    for (let idx = 0; idx < data.claims.length; idx++) {
      const c = data.claims[idx];
      if (!snapExists) {
        unreachableCount++;
        results.push({
          file,
          url: data.url,
          sourceType: data.sourceType,
          claimIndex: idx,
          claim: c.claim,
          quote: c.quote,
          verdict: "page-unreachable",
        });
        continue;
      }
      const normQuote = normalizeText(c.quote);
      const found = normQuote.length > 0 && normSnap.includes(normQuote);
      if (found) {
        verifiedCount++;
        verifiedDomains.add(domain);
        results.push({
          file,
          url: data.url,
          sourceType: data.sourceType,
          claimIndex: idx,
          claim: c.claim,
          quote: c.quote,
          verdict: "verified",
          snapshot: path.basename(snapFile),
        });
      } else {
        notFoundCount++;
        results.push({
          file,
          url: data.url,
          sourceType: data.sourceType,
          claimIndex: idx,
          claim: c.claim,
          quote: c.quote,
          verdict: "not-found",
          snapshot: path.basename(snapFile),
        });
      }
    }
  }

  if (doFetch) {
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  }

  const checked = verifiedCount + notFoundCount;
  const notFoundRate = checked > 0 ? notFoundCount / checked : 0;
  const highNotFound = checked > 0 && notFoundRate > maxNotFoundRate;

  const summary = {
    verified: verifiedCount,
    notFound: notFoundCount,
    pageUnreachable: unreachableCount,
    checked,
    notFoundRate: Number(notFoundRate.toFixed(4)),
    maxNotFoundRate,
    distinctVerifiedDomains: [...verifiedDomains].sort(),
    injectionSuspectedUrls: injectionAlerts,
    schemaProblems,
    claims: results,
  };

  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.writeFileSync(logPath, JSON.stringify(summary, null, 2) + "\n", "utf8");

  console.log(
    `verified: ${verifiedCount}  not-found: ${notFoundCount}  page-unreachable: ${unreachableCount}  not-found-rate: ${(notFoundRate * 100).toFixed(1)}%  domains: ${verifiedDomains.size}`
  );
  for (const a of injectionAlerts) {
    console.log(`INJECTION_SUSPECTED ${a.url} (${a.file}) -> record in docs/00-control/injection-attempts.md`);
  }
  for (const p of schemaProblems) console.log(`PROBLEM ${p}`);
  if (highNotFound) {
    console.log(
      `PROBLEM not-found rate ${(notFoundRate * 100).toFixed(1)}% exceeds ${(maxNotFoundRate * 100).toFixed(0)}% threshold; distrust reader output and re-run stage once`
    );
  }
  const fail = schemaProblems.length > 0 || highNotFound;
  console.log(fail ? "RESULT: FAIL" : "RESULT: PASS");
  process.exit(fail ? 1 : 0);
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isCli) {
  main();
}
