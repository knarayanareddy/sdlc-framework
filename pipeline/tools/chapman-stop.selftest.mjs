#!/usr/bin/env node
// Self-test for pipeline/tools/chapman-stop.mjs
// Run: node pipeline/tools/chapman-stop.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tool = path.join(path.dirname(new URL(import.meta.url).pathname), "chapman-stop.mjs");

function run(name, args, expectExit, expectSubstrings = []) {
  const r = spawnSync("node", [tool, ...args], { encoding: "utf8" });
  const combined = (r.stdout ?? "") + (r.stderr ?? "");
  const missing = expectSubstrings.filter((s) => !combined.includes(s));
  const ok = r.status === expectExit && missing.length === 0;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} (exit ${r.status}, wanted ${expectExit})`);
  if (!ok) {
    if (missing.length) console.log(`  missing: ${JSON.stringify(missing)}`);
    console.log(combined);
  }
  return ok;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chapman-"));
let results = [];
try {
  const fA = path.join(dir, "a.json");
  const fB = path.join(dir, "b.json");
  fs.writeFileSync(
    fA,
    JSON.stringify({
      findings: [
        { id: "F-1", status: "confirmed" },
        { id: "F-2", status: "confirmed" },
        { id: "F-3", status: "confirmed" },
        { id: "F-9", status: "rejected" },
      ],
    })
  );
  fs.writeFileSync(
    fB,
    JSON.stringify({
      findings: [
        { id: "F-1", status: "confirmed" },
        { id: "F-2", status: "confirmed" },
        { id: "F-3", status: "confirmed" },
      ],
    })
  );

  results = [
    run(
      "STOP when FULL round has 0 new findings and expected remaining <= 1 (nA=6, nB=5, m=4 -> rem=0.4)",
      ["--nA", "6", "--nB", "5", "--m", "4", "--round-type", "FULL", "--new-findings", "0", "--full-rounds", "2"],
      0,
      ["DECISION: STOP", "expected remaining 0.40", "optimistic"]
    ),
    run(
      "CONTINUE when round is DIFF even if new findings = 0 and remaining <= 1",
      ["--nA", "6", "--nB", "5", "--m", "4", "--round-type", "DIFF", "--new-findings", "0", "--full-rounds", "2"],
      1,
      ["DECISION: CONTINUE", "DIFF round never counts"]
    ),
    run(
      "CONTINUE when expected remaining > 1 (nA=6, nB=5, m=1 -> N=20, rem=10)",
      ["--nA", "6", "--nB", "5", "--m", "1", "--round-type", "FULL", "--new-findings", "0", "--full-rounds", "2"],
      1,
      ["DECISION: CONTINUE", "exceeds 1"]
    ),
    run(
      "CONTINUE when m=0 and both runs found 0 (warns to calibrate)",
      ["--nA", "0", "--nB", "0", "--m", "0", "--round-type", "FULL", "--new-findings", "0", "--full-rounds", "2"],
      1,
      ["DECISION: CONTINUE", "planted-bug calibration"]
    ),
    run(
      "CONTINUE when FULL round still found new confirmed bugs",
      ["--nA", "6", "--nB", "5", "--m", "4", "--round-type", "FULL", "--new-findings", "2", "--full-rounds", "2"],
      1,
      ["DECISION: CONTINUE", "found 2 new confirmed"]
    ),
    run(
      "STOP_BUDGET_CAP when 3 FULL rounds reached even if remaining > 1",
      ["--nA", "6", "--nB", "5", "--m", "1", "--round-type", "FULL", "--new-findings", "1", "--full-rounds", "3"],
      0,
      ["DECISION: STOP_BUDGET_CAP", "NEEDS-VALIDATION.md"]
    ),
    run(
      "reads two findings.json files directly and ignores rejected findings",
      ["--runA", fA, "--runB", fB, "--round-type", "FULL", "--new-findings", "0", "--full-rounds", "2"],
      0,
      ["nA=3  nB=3  m=3  union=3", "DECISION: STOP"]
    ),
    run(
      "invalid overlap m > min(nA, nB) exits with code 2",
      ["--nA", "2", "--nB", "3", "--m", "4"],
      2,
      ["INVALID: Overlap m cannot exceed min(nA, nB)"]
    ),
  ];
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

const failed = results.filter((x) => !x).length;
console.log(failed === 0 ? `\nall ${results.length} behaviours as expected` : `\n${failed} unexpected result(s)`);
process.exit(failed === 0 ? 0 : 1);
