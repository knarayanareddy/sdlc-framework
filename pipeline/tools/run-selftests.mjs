#!/usr/bin/env node
// Master self-test runner for all mechanical tools in pipeline/tools/.
// Run: node pipeline/tools/run-selftests.mjs
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const toolsDir = path.dirname(new URL(import.meta.url).pathname);
const tests = fs
  .readdirSync(toolsDir)
  .filter((f) => f.endsWith(".selftest.mjs"))
  .sort();

if (tests.length === 0) {
  console.error("no *.selftest.mjs files found");
  process.exit(1);
}

let failedSuites = 0;
for (const file of tests) {
  console.log(`\n--- ${file} ---`);
  const r = spawnSync("node", [path.join(toolsDir, file)], { stdio: "inherit" });
  if (r.status !== 0) failedSuites++;
}

console.log(
  `\n=== PIPELINE TOOLS SELF-TESTS: ${tests.length - failedSuites}/${tests.length} suites passed ===`
);
process.exit(failedSuites === 0 ? 0 : 1);
