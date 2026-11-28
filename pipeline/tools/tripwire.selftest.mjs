#!/usr/bin/env node
// Self-test for pipeline/tools/tripwire.sh
// Run: node pipeline/tools/tripwire.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const tripwire = path.join(repoRoot, "pipeline", "tools", "tripwire.sh");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tripwire-"));
const results = [];

function check(name, cond, detail = "") {
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond && detail) console.log(detail);
  results.push(cond);
}

try {
  // Prepare a minimal isolated workspace with a passing trace-check + spec-freeze
  fs.mkdirSync(path.join(dir, "pipeline", "tools"), { recursive: true });
  fs.mkdirSync(path.join(dir, "docs", "02-spec"), { recursive: true });
  fs.mkdirSync(path.join(dir, "docs", "05-test"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
  for (const f of ["trace-check.mjs", "spec-freeze.mjs", "protected-paths-check.mjs"]) {
    fs.copyFileSync(path.join(repoRoot, "pipeline", "tools", f), path.join(dir, "pipeline", "tools", f));
  }
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "demo", scripts: { typecheck: "node -e 'process.exit(0)'", lint: "node -e 'process.exit(0)'", build: "node -e 'process.exit(0)'" } })
  );
  fs.writeFileSync(
    path.join(dir, "docs", "02-spec", "SPEC.md"),
    `# Demo\n## 8. Requirements\n### SEC-001 Owner scoping\n- Priority: P0\n- Statement: The system shall scope queries by session user.\n- Acceptance:\n  - Given A and B, When B reads A, Then 404.\n- Test level: security\n- Done-when: test passes.\n`
  );
  fs.writeFileSync(
    path.join(dir, "tests", "sec.test.ts"),
    `// @req SEC-001\nexpect(status).toBe(404);\n`
  );
  spawnSync("node", [path.join(dir, "pipeline", "tools", "trace-check.mjs"), "docs/02-spec/SPEC.md", "tests", "--baseline", "docs/05-test/baseline.json"], { cwd: dir });
  spawnSync("node", [path.join(dir, "pipeline", "tools", "spec-freeze.mjs"), "freeze", "docs/02-spec/SPEC.md", "docs/02-spec/spec-freeze.json"], { cwd: dir });

  const logPath = path.join(dir, "docs", "06-build", "slice-01-tripwire.log");
  let r = spawnSync("bash", [tripwire, "--log", logPath], { cwd: dir, encoding: "utf8" });
  check("non-strict run passes when core checks pass and records NOT_VERIFIED for absent optional tools", r.status === 0 && r.stdout.includes("PASS_WITH_NOT_VERIFIED") && fs.existsSync(logPath), r.stdout + r.stderr);

  r = spawnSync("bash", [tripwire, "--strict"], { cwd: dir, encoding: "utf8" });
  check("strict run fails closed when any tool is NOT_VERIFIED", r.status === 1 && r.stdout.includes("strict mode disallows NOT_VERIFIED"), r.stdout + r.stderr);

  // Tamper with test file (remove assertion) -> trace-baseline must fail even in non-strict mode
  fs.writeFileSync(path.join(dir, "tests", "sec.test.ts"), `// @req SEC-001\n`);
  r = spawnSync("bash", [tripwire], { cwd: dir, encoding: "utf8" });
  check("weakened test fails trace-baseline in tripwire", r.status === 1 && r.stdout.includes("trace-baseline") && r.stdout.includes("RESULT: FAIL"), r.stdout + r.stderr);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

const failed = results.filter((x) => !x).length;
console.log(failed === 0 ? `\nall ${results.length} behaviours as expected` : `\n${failed} unexpected result(s)`);
process.exit(failed === 0 ? 0 : 1);
