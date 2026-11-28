#!/usr/bin/env node
// Compatibility/self-test wrapper for the pipeline runner.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const checks = [
  {
    name: "CLI demo detects an edited ledger line",
    command: [path.join(here, "gate-ledger.mjs"), "demo"],
    output: "RESULT: PASS - a single edited line breaks the chain",
  },
  {
    name: "ledger module unit tests pass",
    command: ["--test", path.join(here, "gate-ledger.test.mjs")],
    output: "fail 0",
  },
];

let failed = 0;
for (const check of checks) {
  const result = spawnSync(process.execPath, check.command, { encoding: "utf8" });
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  const ok = result.status === 0 && output.includes(check.output);
  console.log(`${ok ? "ok" : "not ok"} ${check.name}`);
  if (!ok) {
    failed++;
    console.error(output);
  }
}
process.exit(failed ? 1 : 0);
