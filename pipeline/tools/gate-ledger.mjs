#!/usr/bin/env node
// gate-ledger: append-only, hash-chained gate ledger for the SDLC pipeline (v2-00 / R-02).
//
// Each line in docs/gate-ledger.jsonl is a JSON object:
//   { timestamp, phase, gate, status, command, exitCode, commit,
//     filesGivenToVerifier, modelFamily, note, prevHash, hash }
// where hash = sha256(prevHash + "\n" + canonicalJsonWithoutHash).
//
// Usage:
//   node pipeline/tools/gate-ledger.mjs init <ledgerPath> [--force] [--model <family>]
//   node pipeline/tools/gate-ledger.mjs record <ledgerPath> --phase <NN> --gate <Gx>
//     --status <passed|failed|NOT_VERIFIED> --command <cmd> --exit <int> --model <family>
//     [--files f1,f2] [--commit <sha>] [--note <text>]
//   node pipeline/tools/gate-ledger.mjs run <ledgerPath> --phase <NN> --gate <Gx>
//     --command <cmd> --model <family> [--files f1,f2] [--commit <sha>] [--note <text>]
//   node pipeline/tools/gate-ledger.mjs verify <ledgerPath>
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const GENESIS_PREV = "0".repeat(64);
const VALID_GATES = new Set(["GENESIS", "G0", "G1", "G2", "G3", "G4", "G5", "G7", "G9", "G10", "G11", "G12"]);
const VALID_STATUSES = new Set(["passed", "failed", "NOT_VERIFIED"]);
const VALID_PHASE = /^(?:0[0-9]|1[0-2])$/;

function flagValue(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function detectGitCommit() {
  const r = spawnSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" });
  if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  return "no-git";
}

function canonicalPayload(entry) {
  const ordered = {
    timestamp: entry.timestamp,
    phase: entry.phase,
    gate: entry.gate,
    status: entry.status,
    command: entry.command,
    exitCode: entry.exitCode,
    commit: entry.commit,
    filesGivenToVerifier: entry.filesGivenToVerifier,
    modelFamily: entry.modelFamily,
    note: entry.note,
    prevHash: entry.prevHash,
  };
  return JSON.stringify(ordered);
}

function computeHash(entry) {
  return crypto
    .createHash("sha256")
    .update(entry.prevHash + "\n" + canonicalPayload(entry))
    .digest("hex");
}

function validateAndReadLedger(ledgerPath) {
  if (!fs.existsSync(ledgerPath)) {
    return { ok: false, errors: [`ledger not found: ${ledgerPath}`], entries: [] };
  }
  const raw = fs.readFileSync(ledgerPath, "utf8");
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) {
    return { ok: false, errors: ["ledger is empty (missing GENESIS entry)"], entries: [] };
  }
  const errors = [];
  const entries = [];
  let expectedPrev = GENESIS_PREV;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNo = idx + 1;
    let entry;
    try {
      entry = JSON.parse(lines[idx]);
    } catch (err) {
      errors.push(`line ${lineNo}: invalid JSON (${err.message})`);
      break;
    }
    if (idx === 0 && entry.gate !== "GENESIS") {
      errors.push(`line 1: first entry must be gate GENESIS (got '${entry.gate}')`);
    }
    if (idx > 0 && entry.gate === "GENESIS") {
      errors.push(`line ${lineNo}: duplicate GENESIS entry`);
    }
    if (!VALID_GATES.has(entry.gate)) errors.push(`line ${lineNo}: unknown gate '${entry.gate}'`);
    if (!VALID_STATUSES.has(entry.status)) errors.push(`line ${lineNo}: invalid status '${entry.status}'`);
    if (typeof entry.phase !== "string" || !VALID_PHASE.test(entry.phase)) {
      errors.push(`line ${lineNo}: invalid phase '${entry.phase}'`);
    }
    if (typeof entry.command !== "string") errors.push(`line ${lineNo}: command must be a string`);
    if (!Number.isInteger(entry.exitCode)) errors.push(`line ${lineNo}: exitCode must be an integer`);
    if (typeof entry.commit !== "string" || !entry.commit) errors.push(`line ${lineNo}: commit must be non-empty`);
    if (!Array.isArray(entry.filesGivenToVerifier)) {
      errors.push(`line ${lineNo}: filesGivenToVerifier must be an array`);
    }
    if (typeof entry.modelFamily !== "string" || !entry.modelFamily) {
      errors.push(`line ${lineNo}: modelFamily must be non-empty`);
    }
    if (entry.prevHash !== expectedPrev) {
      errors.push(`line ${lineNo}: prevHash mismatch (expected ${expectedPrev.slice(0, 12)}..., got ${String(entry.prevHash).slice(0, 12)}...)`);
    }
    const expectedHash = computeHash(entry);
    if (entry.hash !== expectedHash) {
      errors.push(`line ${lineNo}: hash mismatch (tampering or corruption detected)`);
    }
    expectedPrev = typeof entry.hash === "string" ? entry.hash : "";
    entries.push(entry);
  }
  return { ok: errors.length === 0, errors, entries };
}

function appendEntry(ledgerPath, entryWithoutHash) {
  const hash = computeHash(entryWithoutHash);
  const full = { ...entryWithoutHash, hash };
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  fs.appendFileSync(ledgerPath, JSON.stringify(full) + "\n", "utf8");
  return full;
}

const argv = process.argv.slice(2);
const cmd = argv[0];
const ledgerPath = argv[1];

if (cmd === "demo" && argv.length === 1) {
  const demoDir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP ?? os.tmpdir(), "gate-ledger-demo-"));
  const demoPath = path.join(demoDir, "gate-ledger.jsonl");
  appendEntry(demoPath, {
    timestamp: new Date().toISOString(), phase: "00", gate: "GENESIS", status: "passed",
    command: "gate-ledger demo", exitCode: 0, commit: detectGitCommit(),
    filesGivenToVerifier: [], modelFamily: "script-only", note: "demo genesis", prevHash: GENESIS_PREV,
  });
  appendEntry(demoPath, {
    timestamp: new Date().toISOString(), phase: "00", gate: "G0", status: "passed",
    command: "self-test", exitCode: 0, commit: detectGitCommit(),
    filesGivenToVerifier: [], modelFamily: "script-only", note: "demo record",
    prevHash: validateAndReadLedger(demoPath).entries.at(-1).hash,
  });
  if (!validateAndReadLedger(demoPath).ok) {
    console.error("gate-ledger demo: fresh ledger did not verify");
    process.exit(1);
  }
  const lines = fs.readFileSync(demoPath, "utf8").trimEnd().split("\n");
  const edited = JSON.parse(lines[1]);
  edited.status = "failed";
  lines[1] = JSON.stringify(edited);
  fs.writeFileSync(demoPath, `${lines.join("\n")}\n`, "utf8");
  if (validateAndReadLedger(demoPath).ok) {
    console.error("gate-ledger demo: failed to detect an edited line");
    process.exit(1);
  }
  console.log("gate-ledger demo: intact chain verified; edited line detected");
  fs.rmSync(demoDir, { recursive: true, force: true });
  process.exit(0);
}

if (!cmd || !ledgerPath || !["init", "record", "run", "verify"].includes(cmd)) {
  console.error("Usage: gate-ledger.mjs <init|record|run|verify> <ledgerPath> [options]");
  process.exit(2);
}

if (cmd === "init") {
  const force = argv.includes("--force");
  if (fs.existsSync(ledgerPath) && !force) {
    console.error(`ledger already exists: ${ledgerPath} (use --force to overwrite)`);
    process.exit(2);
  }
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  fs.writeFileSync(ledgerPath, "", "utf8");
  const entry = appendEntry(ledgerPath, {
    timestamp: new Date().toISOString(),
    phase: "00",
    gate: "GENESIS",
    status: "passed",
    command: "gate-ledger init",
    exitCode: 0,
    commit: flagValue(argv, "--commit") ?? detectGitCommit(),
    filesGivenToVerifier: [],
    modelFamily: flagValue(argv, "--model") ?? "orchestrator",
    note: flagValue(argv, "--note") ?? "genesis",
    prevHash: GENESIS_PREV,
  });
  console.log(`GENESIS written: ${entry.hash.slice(0, 16)} (${ledgerPath})`);
  process.exit(0);
}

if (cmd === "verify") {
  const res = validateAndReadLedger(ledgerPath);
  if (!res.ok) {
    for (const e of res.errors) console.log(`PROBLEM ${e}`);
    console.log("RESULT: FAIL");
    process.exit(1);
  }
  const last = res.entries[res.entries.length - 1];
  console.log(`entries: ${res.entries.length}  head: ${last.hash.slice(0, 16)}  RESULT: PASS`);
  process.exit(0);
}

// record or run
const existing = validateAndReadLedger(ledgerPath);
if (!existing.ok) {
  console.error("cannot append to invalid or missing ledger:");
  for (const e of existing.errors) console.error(`  ${e}`);
  process.exit(1);
}

const phase = flagValue(argv, "--phase");
const gate = flagValue(argv, "--gate");
const command = flagValue(argv, "--command");
const modelFamily = flagValue(argv, "--model");
const commit = flagValue(argv, "--commit") ?? detectGitCommit();
const note = flagValue(argv, "--note") ?? "";
const filesRaw = flagValue(argv, "--files");
const filesGivenToVerifier = filesRaw
  ? filesRaw.split(",").map((s) => s.trim()).filter(Boolean)
  : [];

if (!phase || !VALID_PHASE.test(phase)) {
  console.error("--phase must be 00..12");
  process.exit(2);
}
if (!gate || !VALID_GATES.has(gate) || gate === "GENESIS") {
  console.error("--gate must be one of G0, G1, G2, G3, G4, G5, G7, G9, G10, G11, G12");
  process.exit(2);
}
if (!command) {
  console.error("--command is required");
  process.exit(2);
}
if (!modelFamily) {
  console.error("--model is required (e.g. 'claude', 'gpt', 'gemini', 'script-only')");
  process.exit(2);
}

let status;
let exitCode;

if (cmd === "record") {
  status = flagValue(argv, "--status");
  const exitStr = flagValue(argv, "--exit");
  exitCode = exitStr !== undefined ? Number(exitStr) : NaN;
  if (!VALID_STATUSES.has(status)) {
    console.error("--status must be passed, failed, or NOT_VERIFIED");
    process.exit(2);
  }
  if (!Number.isInteger(exitCode)) {
    console.error("--exit must be an integer");
    process.exit(2);
  }
} else {
  // cmd === "run": orchestrator re-runs the command directly and records real exit code
  const r = spawnSync(command, { shell: true, encoding: "utf8" });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  exitCode = typeof r.status === "number" ? r.status : 1;
  status = exitCode === 0 ? "passed" : "failed";
}

const prevHash = existing.entries[existing.entries.length - 1].hash;
const written = appendEntry(ledgerPath, {
  timestamp: new Date().toISOString(),
  phase,
  gate,
  status,
  command,
  exitCode,
  commit,
  filesGivenToVerifier,
  modelFamily,
  note,
  prevHash,
});
console.log(`RECORDED ${written.gate} (${written.status}, exit ${written.exitCode}) hash=${written.hash.slice(0, 16)}`);
process.exit(cmd === "run" ? exitCode : 0);
