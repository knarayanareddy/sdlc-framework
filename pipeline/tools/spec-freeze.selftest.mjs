#!/usr/bin/env node
// Self-test for pipeline/tools/spec-freeze.mjs
// Run: node pipeline/tools/spec-freeze.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const tool = path.join(path.dirname(new URL(import.meta.url).pathname), "spec-freeze.mjs");
const runTool = (args) => spawnSync("node", [tool, ...args], { encoding: "utf8" });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sfreeze-"));
const specPath = path.join(dir, "SPEC.md");
const freezeFile = path.join(dir, "spec-freeze.json");
const changesPath = path.join(dir, "CHANGES.md");
const results = [];

function check(name, cond, detail = "") {
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond && detail) console.log(detail);
  results.push(cond);
}

try {
  fs.writeFileSync(specPath, "# Spec\n### REQ-001 Demo\n- Priority: P0\n");

  let r = runTool(["freeze", specPath, freezeFile]);
  check("freeze writes spec-freeze.json", r.status === 0 && r.stdout.includes("SPEC FROZEN:") && fs.existsSync(freezeFile), r.stdout + r.stderr);

  r = runTool(["verify", specPath, freezeFile]);
  check("verify passes on unmodified spec", r.status === 0 && r.stdout.includes("RESULT: PASS"), r.stdout + r.stderr);

  // Silent drift without CHANGES.md
  const updatedSpec = "# Spec\n### REQ-001 Demo\n- Priority: P0\n### SEC-001 Added\n";
  fs.writeFileSync(specPath, updatedSpec);
  const newShort = crypto.createHash("sha256").update(updatedSpec, "utf8").digest("hex").slice(0, 12);

  r = runTool(["verify", specPath, freezeFile]);
  check("silent spec edit without CHANGES.md fails", r.status === 1 && r.stdout.includes("spec modified after freeze") && r.stdout.includes(newShort), r.stdout + r.stderr);

  // CHANGES.md exists but does not cite new hash
  fs.writeFileSync(changesPath, "## Change 1 (000000000000)\nAffected tests: tests/a.test.ts\n");
  r = runTool(["verify", specPath, freezeFile, "--changes", changesPath]);
  check("CHANGES.md without current hash fails", r.status === 1 && r.stdout.includes(`no entry citing '${newShort}'`), r.stdout + r.stderr);

  // CHANGES.md cites hash but omits Affected tests
  fs.writeFileSync(changesPath, `## Change 1 (${newShort})\nAdded SEC-001.\n`);
  r = runTool(["verify", specPath, freezeFile, "--changes", changesPath]);
  check("CHANGES.md entry missing Affected tests fails", r.status === 1 && r.stdout.includes("must include 'Affected tests:'"), r.stdout + r.stderr);

  // CHANGES.md cites hash AND lists affected tests
  fs.writeFileSync(changesPath, `## Change 1 (${newShort})\nAdded SEC-001.\nAffected tests: tests/security/sec-001.test.ts\n`);
  r = runTool(["verify", specPath, freezeFile, "--changes", changesPath]);
  check("CHANGES.md entry with hash and affected tests passes", r.status === 0 && r.stdout.includes("RESULT: PASS"), r.stdout + r.stderr);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

const failed = results.filter((x) => !x).length;
console.log(failed === 0 ? `\nall ${results.length} behaviours as expected` : `\n${failed} unexpected result(s)`);
process.exit(failed === 0 ? 0 : 1);
