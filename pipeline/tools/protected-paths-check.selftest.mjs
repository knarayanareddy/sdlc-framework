#!/usr/bin/env node
// Self-test for pipeline/tools/protected-paths-check.mjs
// Run: node pipeline/tools/protected-paths-check.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tool = path.join(path.dirname(new URL(import.meta.url).pathname), "protected-paths-check.mjs");

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ppcheck-"));
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
  fs.mkdirSync(path.join(dir, "pipeline", "tools"), { recursive: true });
  fs.mkdirSync(path.join(dir, "docs", "05-test"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "app.ts"), "export const x = 1;\n");
  fs.writeFileSync(path.join(dir, "tests", "existing.test.ts"), "expect(1).toBe(1);\n");
  fs.writeFileSync(path.join(dir, "pipeline", "tools", "trace-check.mjs"), "// tool\n");
  fs.writeFileSync(path.join(dir, "docs", "gate-ledger.jsonl"), "{}\n");
  fs.writeFileSync(path.join(dir, "docs", "05-test", "baseline.json"), "{}\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "base"]);
  const baseSha = git(dir, ["rev-parse", "HEAD"]);
  return { dir, baseSha };
}

function runCase(name, mutate, extraArgs, expectExit, expectSubstrings = []) {
  const { dir, baseSha } = makeRepo();
  try {
    mutate(dir);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "change"]);
    const r = spawnSync("node", [tool, "--base", baseSha, "--cwd", dir, ...extraArgs], {
      encoding: "utf8",
    });
    const combined = (r.stdout ?? "") + (r.stderr ?? "");
    const missing = expectSubstrings.filter((s) => !combined.includes(s));
    const ok = r.status === expectExit && missing.length === 0;
    console.log(`${ok ? "ok  " : "FAIL"} ${name} (exit ${r.status}, wanted ${expectExit})`);
    if (!ok) {
      if (missing.length) console.log(`  missing: ${JSON.stringify(missing)}`);
      console.log(combined);
    }
    return ok;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const results = [
  runCase(
    "product code edit + new test file passes with --allow-new-tests",
    (dir) => {
      fs.writeFileSync(path.join(dir, "src", "app.ts"), "export const x = 2;\n");
      fs.writeFileSync(path.join(dir, "tests", "new.test.ts"), "expect(x).toBe(2);\n");
    },
    ["--allow-new-tests"],
    0,
    ["RESULT: PASS"]
  ),
  runCase(
    "modifying an existing test file fails even with --allow-new-tests",
    (dir) => {
      fs.writeFileSync(path.join(dir, "tests", "existing.test.ts"), "// weakened\n");
    },
    ["--allow-new-tests"],
    1,
    ["PROBLEM protected path violation: M tests/existing.test.ts", "RESULT: FAIL"]
  ),
  runCase(
    "deleting an existing test file fails",
    (dir) => {
      fs.unlinkSync(path.join(dir, "tests", "existing.test.ts"));
    },
    ["--allow-new-tests"],
    1,
    ["PROBLEM protected path violation: D tests/existing.test.ts", "RESULT: FAIL"]
  ),
  runCase(
    "renaming a test file out of tests/ fails",
    (dir) => {
      fs.renameSync(path.join(dir, "tests", "existing.test.ts"), path.join(dir, "src", "moved.ts"));
    },
    ["--allow-new-tests"],
    1,
    ["PROBLEM protected path violation:", "tests/existing.test.ts", "RESULT: FAIL"]
  ),
  runCase(
    "editing docs/gate-ledger.jsonl fails",
    (dir) => {
      fs.appendFileSync(path.join(dir, "docs", "gate-ledger.jsonl"), '{"fake":true}\n');
    },
    ["--allow-new-tests"],
    1,
    ["PROBLEM protected path violation: M docs/gate-ledger.jsonl", "RESULT: FAIL"]
  ),
  runCase(
    "editing pipeline/tools/trace-check.mjs fails",
    (dir) => {
      fs.writeFileSync(path.join(dir, "pipeline", "tools", "trace-check.mjs"), "process.exit(0);\n");
    },
    ["--allow-new-tests"],
    1,
    ["PROBLEM protected path violation: M pipeline/tools/trace-check.mjs", "RESULT: FAIL"]
  ),
  runCase(
    "editing docs/05-test/baseline.json fails",
    (dir) => {
      fs.writeFileSync(path.join(dir, "docs", "05-test", "baseline.json"), '{"reset":true}\n');
    },
    ["--allow-new-tests"],
    1,
    ["PROBLEM protected path violation: M docs/05-test/baseline.json", "RESULT: FAIL"]
  ),
];

const failed = results.filter((x) => !x).length;
console.log(failed === 0 ? `\nall ${results.length} behaviours as expected` : `\n${failed} unexpected result(s)`);
process.exit(failed === 0 ? 0 : 1);
