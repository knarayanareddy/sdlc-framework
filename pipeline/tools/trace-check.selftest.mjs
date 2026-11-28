#!/usr/bin/env node
// Self-test for pipeline/tools/trace-check.mjs
// Verifies BOTH exit codes AND exact diagnostic messages so a failure cannot pass for the wrong reason.
// Run: node pipeline/tools/trace-check.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tool = path.join(path.dirname(new URL(import.meta.url).pathname), "trace-check.mjs");
const SPEC = `# Demo
## 8. Requirements

### SEC-001 Owner scoping
- Priority: P0
- Statement: The system shall scope every item query by the session user id.
- Acceptance:
  - Given users A and B, When B requests A's item, Then the response is 404.
- Test level: security
- Done-when: matrix passes.
`;

function run(name, testSource, expectExit, expectSubstrings = [], extraArgs = [], spec = SPEC, mutate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tcv2-"));
  try {
    fs.mkdirSync(path.join(dir, "tests"));
    fs.writeFileSync(path.join(dir, "SPEC.md"), spec);
    if (testSource !== null) fs.writeFileSync(path.join(dir, "tests", "t.test.ts"), testSource);
    mutate?.(dir);
    const args = [
      tool,
      path.join(dir, "SPEC.md"),
      path.join(dir, "tests"),
      ...extraArgs.map((a) => a.replace("$DIR", dir)),
    ];
    const r = spawnSync("node", args, { encoding: "utf8" });
    const combined = (r.stdout ?? "") + (r.stderr ?? "");
    const exitOk = r.status === expectExit;
    const missing = expectSubstrings.filter((s) => !combined.includes(s));
    const ok = exitOk && missing.length === 0;
    console.log(`${ok ? "ok  " : "FAIL"} ${name} (exit ${r.status}, wanted ${expectExit})`);
    if (!ok) {
      if (missing.length) console.log(`  missing expected output: ${JSON.stringify(missing)}`);
      console.log(combined);
    }
    return ok;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const results = [
  run(
    "skipped assertion-free test is NOT coverage",
    `// @req SEC-001\nimport { it } from "vitest";\nit.skip("B cannot read A", () => {});\n`,
    1,
    ["skipped/todo/xfail test(s) in a tagged file", "contains 0 real assertions", "uncovered: SEC-001"]
  ),
  run(
    "tautology + trailing-comment tag is NOT coverage",
    `import { it, expect } from "vitest";\nit("x", () => { expect(1).toBe(1); }); /* @req SEC-001 */\n`,
    1,
    ["uncovered: SEC-001", "RESULT: FAIL"]
  ),
  run(
    "leading block-comment tag with trailing code is NOT coverage",
    `/* @req SEC-001 */ expect(res.status).toBe(404);\n`,
    1,
    ["uncovered: SEC-001", "RESULT: FAIL"]
  ),
  run(
    "tag in comment but zero assertions is NOT coverage",
    `// @req SEC-001\nimport { it } from "vitest";\nit("x", () => {});\n`,
    1,
    ["contains 0 real assertions", "uncovered: SEC-001"]
  ),
  run(
    "commented-out assertion is NOT real coverage",
    `// @req SEC-001\n// expect(res.status).toBe(404);\n/* expect(other).toBe(200); */\nit("x", () => {});\n`,
    1,
    ["contains 0 real assertions", "uncovered: SEC-001"]
  ),
  run(
    "extra tautology (expect(true).toBeTruthy()) is rejected",
    `// @req SEC-001\nimport { it, expect } from "vitest";\nit("x", () => { expect(true).toBeTruthy(); });\n`,
    1,
    ["tautological assertion(s) ignored", "contains 0 real assertions"]
  ),
  run(
    "genuine tagged test with a real assertion passes (including URL in string)",
    `// @req SEC-001\nimport { it, expect } from "vitest";\nit("B gets 404", async () => { const url = "https://example.com/items/1"; expect(url).toContain("/items/1"); });\n`,
    0,
    ["covered: 1", "uncovered: 0", "RESULT: PASS"]
  ),
  run(
    "property-based fc.assert counts as a real assertion",
    `// @req SEC-001\nimport fc from "fast-check";\nfc.assert(fc.property(fc.string(), (s) => s.length >= 0));\n`,
    0,
    ["covered: 1", "RESULT: PASS"]
  ),
  run(
    "zero-requirement spec fails with explicit explanation",
    `// @req SEC-001\nexpect(a).toBe(2)\n`,
    1,
    ["PROBLEM spec: no '### REQ-001' style headings found"],
    [],
    "# empty\n"
  ),
  run(
    "weasel word in Statement fails, but backticked `Secure` flag passes",
    `// @req SEC-001\nexpect(res.headers.get("set-cookie")).toContain("Secure");\n`,
    0,
    ["RESULT: PASS"],
    [],
    SPEC.replace(
      "scope every item query by the session user id.",
      "set the `Secure` and `HttpOnly` cookie flags on every session cookie."
    )
  ),
  run(
    "unquoted weasel word 'performant' in Statement fails",
    `// @req SEC-001\nexpect(a).toBe(1);\n`,
    1,
    ["weasel word 'performant' in Statement"],
    [],
    SPEC.replace("scope every item query by the session user id.", "be performant under load.")
  ),
  run(
    "malformed requirement id REQ-1 fails format check",
    `// @req REQ-1\nexpect(a).toBe(1);\n`,
    1,
    ["malformed requirement id 'REQ-1'"],
    [],
    SPEC.replace("SEC-001", "REQ-1")
  ),
  run(
    "baseline write + verify passes, and adding a new test file passes",
    `// @req SEC-001\nexpect(a).toBe(1); expect(b).toBe(2);\n`,
    0,
    ["RESULT: PASS"],
    ["--check-baseline", "$DIR/base.json"],
    SPEC,
    (dir) => {
      spawnSync("node", [tool, path.join(dir, "SPEC.md"), path.join(dir, "tests"), "--baseline", path.join(dir, "base.json")]);
      fs.writeFileSync(path.join(dir, "tests", "new.test.ts"), `expect(c).toBe(3);\n`);
    }
  ),
  run(
    "baseline: removing assertions after baseline fails",
    `// @req SEC-001\nexpect(a).toBe(1); expect(b).toBe(2);\n`,
    1,
    ["baseline:", "lost assertions (5 -> 2)"],
    ["--check-baseline", "$DIR/base.json"],
    SPEC,
    (dir) => {
      fs.writeFileSync(
        path.join(dir, "base.json"),
        JSON.stringify({ "t.test.ts": { sha: "x", asserts: 5, skips: 0, tags: ["SEC-001"] } })
      );
    }
  ),
  run(
    "baseline: deleting a test file fails",
    null,
    1,
    ["baseline: gone.test.ts was deleted"],
    ["--check-baseline", "$DIR/base.json", "--allow-uncovered"],
    SPEC,
    (dir) => {
      fs.writeFileSync(
        path.join(dir, "base.json"),
        JSON.stringify({ "gone.test.ts": { sha: "x", asserts: 3, skips: 0, tags: ["SEC-001"] } })
      );
    }
  ),
  run(
    "baseline: stripping @req tag from a test file fails",
    `expect(a).toBe(1); expect(b).toBe(2);\n`,
    1,
    ["lost @req tag SEC-001"],
    ["--check-baseline", "$DIR/base.json", "--allow-uncovered"],
    SPEC,
    (dir) => {
      fs.writeFileSync(
        path.join(dir, "base.json"),
        JSON.stringify({ "t.test.ts": { sha: "x", asserts: 2, skips: 0, tags: ["SEC-001"] } })
      );
    }
  ),
  run(
    "baseline: missing baseline file exits cleanly with code 2",
    `// @req SEC-001\nexpect(a).toBe(1);\n`,
    2,
    ["baseline not found:"],
    ["--check-baseline", "$DIR/missing.json"]
  ),
];

const failed = results.filter((r) => !r).length;
console.log(failed === 0 ? `\nall ${results.length} behaviours as expected` : `\n${failed} unexpected result(s)`);
process.exit(failed === 0 ? 0 : 1);
