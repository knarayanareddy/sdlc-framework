#!/usr/bin/env node
// Compatibility/self-test wrapper for the pipeline runner.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const result = spawnSync(process.execPath, ["--test", path.join(here, "quote-verify.test.mjs")], { encoding: "utf8" });
const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
if (result.status !== 0 || !output.includes("fail 0")) {
  console.error(output);
  process.exit(1);
}
console.log("ok quote verifier module unit tests pass");
