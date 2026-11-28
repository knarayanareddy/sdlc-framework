#!/usr/bin/env node
// protected-paths-check: verifies build agents did not tamper with protected paths
// (v2-00 §3 / R-02). Works via git diff even when OS read-only mounts are unavailable.
//
// Usage:
//   node pipeline/tools/protected-paths-check.mjs --base <gitRef> [--policy <protected-paths.txt>]
//     [--allow-new-tests] [--include-worktree] [--cwd <repoDir>]
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const DEFAULT_RULES = [
  { pattern: "tests/**", allowAdd: true },
  { pattern: "pipeline/tools/**", allowAdd: false },
  { pattern: "docs/gate-ledger.jsonl", allowAdd: false },
  { pattern: "docs/progress.json", allowAdd: false },
  { pattern: "docs/00-control/**", allowAdd: false },
  { pattern: "docs/05-test/baseline.json", allowAdd: false },
];

function flagValue(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function loadPolicy(policyPath, allowNewTestsFlag) {
  if (!policyPath) {
    return DEFAULT_RULES.map((r) => ({
      ...r,
      allowAdd: r.pattern === "tests/**" ? allowNewTestsFlag : r.allowAdd,
    }));
  }
  if (!fs.existsSync(policyPath)) {
    console.error(`policy file not found: ${policyPath}`);
    process.exit(2);
  }
  const rules = [];
  for (const raw of fs.readFileSync(policyPath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    // Syntax: `<glob>` or `<glob> allow-add`
    const parts = line.split(/\s+/);
    const pattern = parts[0];
    const allowAdd = parts.includes("allow-add") || (pattern === "tests/**" && allowNewTestsFlag);
    rules.push({ pattern, allowAdd });
  }
  return rules;
}

function globToRegex(pattern) {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "(?:.*/)?")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*");
  return new RegExp(`^${escaped}$`);
}

function main() {
  const argv = process.argv.slice(2);
  const base = flagValue(argv, "--base");
  const policyPath = flagValue(argv, "--policy");
  const cwd = flagValue(argv, "--cwd") ?? process.cwd();
  const allowNewTests = argv.includes("--allow-new-tests");
  const includeWorktree = argv.includes("--include-worktree");

  if (!base) {
    console.error("Usage: protected-paths-check.mjs --base <gitRef> [--policy <file>] [--allow-new-tests] [--include-worktree]");
    process.exit(2);
  }

  const rules = loadPolicy(policyPath, allowNewTests).map((r) => ({
    ...r,
    re: globToRegex(r.pattern),
  }));

  const diffArgs = includeWorktree
    ? ["diff", "--name-status", "-M", base]
    : ["diff", "--name-status", "-M", `${base}..HEAD`];
  const r = spawnSync("git", diffArgs, { cwd, encoding: "utf8" });
  if (r.status !== 0) {
    console.error(`git diff failed: ${r.stderr.trim()}`);
    process.exit(2);
  }

  const violations = [];
  const lines = r.stdout.split(/\r?\n/).filter((l) => l.trim().length > 0);
  for (const line of lines) {
    const cols = line.split("\t");
    const statusRaw = cols[0];
    const status = statusRaw[0]; // A, M, D, R, C, T
    const paths = status === "R" || status === "C" ? [cols[1], cols[2]] : [cols[1]];

    for (const filePath of paths) {
      if (!filePath) continue;
      const posix = filePath.split(path.sep).join("/");
      for (const rule of rules) {
        if (!rule.re.test(posix)) continue;
        if (status === "A" && rule.allowAdd) continue;
        violations.push(`${statusRaw} ${posix} (matches protected rule '${rule.pattern}')`);
        break;
      }
    }
  }

  console.log(`checked ${lines.length} changed path(s) against ${rules.length} protected rule(s)`);
  for (const v of violations) console.log(`PROBLEM protected path violation: ${v}`);
  const fail = violations.length > 0;
  console.log(fail ? "RESULT: FAIL" : "RESULT: PASS");
  process.exit(fail ? 1 : 0);
}

main();
