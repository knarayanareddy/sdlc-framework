#!/usr/bin/env node
// spec-freeze: content-hashed spec freeze and silent-drift detector (v2 / R-12).
//
// Usage:
//   node pipeline/tools/spec-freeze.mjs freeze <specPath> <freezeFile>
//   node pipeline/tools/spec-freeze.mjs verify <specPath> <freezeFile> [--changes <CHANGES.md>]
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

function flagValue(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function detectGitCommit() {
  const r = spawnSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : "no-git";
}

function hashFile(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  const sha256 = crypto.createHash("sha256").update(text, "utf8").digest("hex");
  const requirementsCount = [...text.matchAll(/^###\s+(?:REQ|SEC|NFR)-\d+\b/gm)].length;
  return { sha256, requirementsCount };
}

const argv = process.argv.slice(2);
const cmd = argv[0];
const specPath = argv[1];
const freezeFile = argv[2];

if (!cmd || !specPath || !freezeFile || !["freeze", "verify"].includes(cmd)) {
  console.error("Usage: spec-freeze.mjs <freeze|verify> <specPath> <freezeFile> [--changes <CHANGES.md>]");
  process.exit(2);
}
if (!fs.existsSync(specPath)) {
  console.error(`spec not found: ${specPath}`);
  process.exit(2);
}

const current = hashFile(specPath);

if (cmd === "freeze") {
  const record = {
    specPath,
    sha256: current.sha256,
    shortHash: current.sha256.slice(0, 12),
    requirementsCount: current.requirementsCount,
    commit: detectGitCommit(),
    frozenAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(freezeFile), { recursive: true });
  fs.writeFileSync(freezeFile, JSON.stringify(record, null, 2) + "\n", "utf8");
  console.log(`SPEC FROZEN: ${record.shortHash} (${record.requirementsCount} requirements) -> ${freezeFile}`);
  process.exit(0);
}

// verify
if (!fs.existsSync(freezeFile)) {
  console.error(`freeze file not found: ${freezeFile}`);
  process.exit(2);
}
let frozen;
try {
  frozen = JSON.parse(fs.readFileSync(freezeFile, "utf8"));
} catch (err) {
  console.error(`invalid freeze file: ${freezeFile} (${err.message})`);
  process.exit(2);
}

if (current.sha256 === frozen.sha256) {
  console.log(`spec hash: ${current.sha256.slice(0, 12)} (matches frozen baseline)  RESULT: PASS`);
  process.exit(0);
}

const currentShort = current.sha256.slice(0, 12);
const changesPath = flagValue(argv, "--changes") ?? path.join(path.dirname(specPath), "CHANGES.md");

if (!fs.existsSync(changesPath)) {
  console.log(
    `PROBLEM spec modified after freeze (${String(frozen.sha256).slice(0, 12)} -> ${currentShort}) with no ${changesPath}`
  );
  console.log("RESULT: FAIL");
  process.exit(1);
}

const changesText = fs.readFileSync(changesPath, "utf8");
// Find the entry block that references the current spec hash prefix
const sections = changesText.split(/^##\s+/m);
const matchingSection = sections.find((s) => s.includes(currentShort));

if (!matchingSection) {
  console.log(
    `PROBLEM spec modified (${String(frozen.sha256).slice(0, 12)} -> ${currentShort}) but ${changesPath} has no entry citing '${currentShort}'`
  );
  console.log("RESULT: FAIL");
  process.exit(1);
}

const hasAffectedTests =
  /affected tests\s*:/i.test(matchingSection) &&
  /(?:tests\/|\.(?:test|spec)\.(?:ts|tsx|js|mjs|cjs))/i.test(matchingSection);

if (!hasAffectedTests) {
  console.log(
    `PROBLEM ${changesPath} entry for '${currentShort}' must include 'Affected tests:' listing affected test file(s)`
  );
  console.log("RESULT: FAIL");
  process.exit(1);
}

console.log(
  `spec modified (${String(frozen.sha256).slice(0, 12)} -> ${currentShort}), documented with affected tests in ${changesPath}  RESULT: PASS`
);
process.exit(0);
