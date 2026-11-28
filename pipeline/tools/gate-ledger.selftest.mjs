#!/usr/bin/env node
// Self-test for pipeline/tools/gate-ledger.mjs (including G0 tamper test).
// Run: node pipeline/tools/gate-ledger.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tool = path.join(path.dirname(new URL(import.meta.url).pathname), "gate-ledger.mjs");

function runTool(args) {
  return spawnSync("node", [tool, ...args], { encoding: "utf8" });
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gledger-"));
const ledger = path.join(dir, "gate-ledger.jsonl");
const results = [];

function check(name, cond, detail = "") {
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond && detail) console.log(detail);
  results.push(cond);
}

try {
  // 1. Init genesis
  let r = runTool(["init", ledger, "--commit", "abc1234", "--model", "orchestrator"]);
  check("init writes GENESIS entry", r.status === 0 && r.stdout.includes("GENESIS written:"), r.stdout + r.stderr);

  // 2. Verify genesis-only ledger
  r = runTool(["verify", ledger]);
  check("verify passes on genesis ledger", r.status === 0 && r.stdout.includes("entries: 1") && r.stdout.includes("RESULT: PASS"), r.stdout + r.stderr);

  // 3. Run a real passing command
  r = runTool([
    "run", ledger, "--phase", "02", "--gate", "G2",
    "--command", "node -e \"process.exit(0)\"",
    "--model", "script-only", "--files", "docs/02-spec/SPEC.md", "--commit", "abc1234",
  ]);
  check("run executes passing command and records passed", r.status === 0 && r.stdout.includes("RECORDED G2 (passed, exit 0)"), r.stdout + r.stderr);

  // 4. Run a real failing command
  r = runTool([
    "run", ledger, "--phase", "05", "--gate", "G5",
    "--command", "node -e \"process.exit(1)\"",
    "--model", "script-only", "--files", "docs/02-spec/SPEC.md,tests", "--commit", "abc1234",
  ]);
  check("run executes failing command and records failed with exit 1", r.status === 1 && r.stdout.includes("RECORDED G5 (failed, exit 1)"), r.stdout + r.stderr);

  // 5. Record explicit NOT_VERIFIED
  r = runTool([
    "record", ledger, "--phase", "07", "--gate", "G7",
    "--status", "NOT_VERIFIED", "--command", "zap-baseline", "--exit", "127",
    "--model", "claude", "--note", "NOT_VERIFIED: single-model-family", "--commit", "abc1234",
  ]);
  check("record logs NOT_VERIFIED cleanly", r.status === 0 && r.stdout.includes("RECORDED G7 (NOT_VERIFIED, exit 127)"), r.stdout + r.stderr);

  // 6. Verify 4-entry chain
  r = runTool(["verify", ledger]);
  check("verify passes on intact 4-entry chain", r.status === 0 && r.stdout.includes("entries: 4") && r.stdout.includes("RESULT: PASS"), r.stdout + r.stderr);

  // 7. Reject invalid gate name
  r = runTool([
    "record", ledger, "--phase", "07", "--gate", "G99",
    "--status", "passed", "--command", "true", "--exit", "0", "--model", "script-only",
  ]);
  check("invalid gate name is rejected", r.status === 2 && r.stderr.includes("--gate must be"), r.stdout + r.stderr);

  // 8. Tamper test (edit status on line 3 from failed -> passed)
  const tampered = path.join(dir, "tampered.jsonl");
  const lines = fs.readFileSync(ledger, "utf8").trim().split("\n");
  const edited = lines.slice();
  edited[2] = edited[2].replace('"failed"', '"passed"');
  fs.writeFileSync(tampered, edited.join("\n") + "\n");
  r = runTool(["verify", tampered]);
  check("tamper test: flipping failed->passed fails verification", r.status === 1 && r.stdout.includes("line 3: hash mismatch"), r.stdout + r.stderr);

  // 9. Deletion test (delete middle line 2)
  const deleted = path.join(dir, "deleted.jsonl");
  fs.writeFileSync(deleted, [lines[0], lines[2], lines[3]].join("\n") + "\n");
  r = runTool(["verify", deleted]);
  check("deletion test: dropping a middle line breaks prevHash chain", r.status === 1 && r.stdout.includes("line 2: prevHash mismatch"), r.stdout + r.stderr);

  // 10. Refuse appending to a tampered ledger
  r = runTool([
    "record", tampered, "--phase", "10", "--gate", "G10",
    "--status", "passed", "--command", "true", "--exit", "0", "--model", "script-only",
  ]);
  check("refuses to append to a tampered ledger", r.status === 1 && r.stderr.includes("cannot append to invalid"), r.stdout + r.stderr);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

const failed = results.filter((x) => !x).length;
console.log(failed === 0 ? `\nall ${results.length} behaviours as expected` : `\n${failed} unexpected result(s)`);
process.exit(failed === 0 ? 0 : 1);
