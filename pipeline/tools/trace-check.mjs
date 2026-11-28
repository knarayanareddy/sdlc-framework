#!/usr/bin/env node
// trace-check v2: mechanical spec linter + requirement <-> test traceability gate
// that cannot be satisfied by comments, skips, or tautological assertions.
//
// Usage:
//   node pipeline/tools/trace-check.mjs [specPath] [testsDir] [--allow-uncovered]
//   node pipeline/tools/trace-check.mjs <spec> <testsDir> [--allow-uncovered] --baseline <file.json>
//   node pipeline/tools/trace-check.mjs <spec> <testsDir> [--allow-uncovered] --check-baseline <file.json>
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const argv = process.argv.slice(2);
const flagValue = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const positional = argv.filter(
  (a, i) => !a.startsWith("--") && !(i > 0 && /^--(baseline|check-baseline)$/.test(argv[i - 1]))
);
const allowUncovered = argv.includes("--allow-uncovered");
const specPath = positional[0] ?? "docs/02-spec/SPEC.md";
const testsDir = positional[1] ?? "tests";
const writeBaseline = flagValue("--baseline");
const checkBaseline = flagValue("--check-baseline");

if (!fs.existsSync(specPath)) {
  console.error(`spec not found: ${specPath}`);
  process.exit(2);
}
if (checkBaseline && !fs.existsSync(checkBaseline)) {
  console.error(`baseline not found: ${checkBaseline}`);
  process.exit(2);
}

// Strip JS/TS comments while preserving string/template literals so commented-out
// assertions cannot pass as real coverage and URLs inside strings stay intact.
function stripComments(source) {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    // String or template literal
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      out += ch;
      i++;
      while (i < n) {
        const c = source[i];
        out += c;
        if (c === "\\" && i + 1 < n) {
          out += source[i + 1];
          i += 2;
          continue;
        }
        i++;
        if (c === quote) break;
      }
      continue;
    }
    // Line comment
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    // Block comment
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n) {
        if (source[i] === "*" && source[i + 1] === "/") {
          i += 2;
          break;
        }
        out += source[i] === "\n" ? "\n" : " ";
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

const problems = [];
const spec = fs.readFileSync(specPath, "utf8");

// Detect malformed requirement headings (e.g. REQ_001 or REQ-1) as well as valid ones.
for (const m of spec.matchAll(/^###\s+((?:REQ|SEC|NFR)[-_]\S+)/gm)) {
  const rawId = m[1];
  if (!/^(?:REQ|SEC|NFR)-\d{3,}$/.test(rawId)) {
    problems.push(`spec: malformed requirement id '${rawId}' (expected REQ-001, SEC-001, or NFR-001 with >=3 digits)`);
  }
}

const heads = [...spec.matchAll(/^###\s+((?:REQ|SEC|NFR)-\d+)\b.*$/gm)];
const reqs = heads.map((m, i) => {
  const start = m.index ?? 0;
  const end = i + 1 < heads.length ? (heads[i + 1].index ?? spec.length) : spec.length;
  return { id: m[1], block: spec.slice(start, end).split(/^##\s/m)[0] };
});
if (reqs.length === 0) {
  problems.push("spec: no '### REQ-001' style headings found, nothing to trace");
}

const WEASEL_WORDS =
  /\b(fast|robust|user-friendly|secure|scalable|intuitive|seamless|appropriate|reasonable|efficient|performant)\b/i;

const ids = new Set();
for (const r of reqs) {
  if (ids.has(r.id)) problems.push(`${r.id}: duplicate id`);
  ids.add(r.id);
  if (!/Priority:\s*P[012]/.test(r.block)) problems.push(`${r.id}: missing Priority (P0/P1/P2)`);
  if (!/Statement:/.test(r.block)) problems.push(`${r.id}: missing Statement`);
  if (!/Acceptance:/.test(r.block) || !/Given[\s\S]*When[\s\S]*Then/.test(r.block)) {
    problems.push(`${r.id}: missing Given/When/Then`);
  }
  if (!/Test level:/.test(r.block)) problems.push(`${r.id}: missing Test level`);
  if (!/Done-when:/.test(r.block)) problems.push(`${r.id}: missing Done-when`);
  const statementRaw = (r.block.split("Statement:")[1] ?? "").split(/\n-\s+Acceptance:/)[0];
  // Ignore backticked technical identifiers (e.g. `Secure` cookie flag) when linting weasel words.
  const statement = statementRaw.replace(/`[^`]*`/g, "");
  const weasel = statement.match(WEASEL_WORDS);
  if (weasel) {
    problems.push(`${r.id}: weasel word '${weasel[1]}' in Statement, use a number or an observable behaviour`);
  }
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(test|spec)\.(ts|tsx|js|mjs|cjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

const TAUTOLOGY =
  /(?:expect\(\s*(true|false|null|undefined|\d+|"[^"]*"|'[^']*')\s*\)\s*\.(?:toBe|toEqual|toStrictEqual)\(\s*\1\s*\)|expect\(\s*true\s*\)\s*\.toBeTruthy\(\s*\)|expect\(\s*false\s*\)\s*\.toBeFalsy\(\s*\)|expect\(\s*null\s*\)\s*\.toBeNull\(\s*\)|expect\(\s*undefined\s*\)\s*\.toBeUndefined\(\s*\)|assert\.ok\(\s*true\s*\)|assert\.(?:strictEqual|equal|deepStrictEqual)\(\s*(true|false|null|undefined|\d+|"[^"]*"|'[^']*')\s*,\s*\2\s*\))/g;
const ASSERT =
  /\b(expect\s*\(|assert(?:\.\w+)?\s*\(|should\.|toMatchSnapshot|toHaveScreenshot|fc\.assert\s*\()/g;
const SKIP =
  /\b(it|test|describe)\.(skip|todo|fixme|fails)\b|\b(xit|xtest|xdescribe)\s*\(|\btest\.skip\s*\(|\bxfail\b/g;

// Standalone comment-line tags only:
// - line comment: `// @req SEC-001` at start of line
// - block comment: `/* @req SEC-001 */` or `* @req SEC-001` with no trailing code on the line
const LINE_TAG = /^[ \t]*\/\/[ \t]*@req[ \t]+((?:(?:REQ|SEC|NFR)-\d+[\s,]*)+)/gm;
const BLOCK_TAG = /^[ \t]*(?:\/\*+|\*)[ \t]*@req[ \t]+((?:(?:REQ|SEC|NFR)-\d+[\s,]*)+)[ \t]*(?:\*\/[ \t]*)?$/gm;

const files = walk(testsDir)
  .sort()
  .map((f) => {
    const text = fs.readFileSync(f, "utf8");
    const code = stripComments(text);
    const rawAsserts = (code.match(ASSERT) ?? []).length;
    const tautologies = (code.match(TAUTOLOGY) ?? []).length;
    const lineTags = [...text.matchAll(LINE_TAG)].flatMap((m) => m[1].match(/(?:REQ|SEC|NFR)-\d+/g) ?? []);
    const blockTags = [...text.matchAll(BLOCK_TAG)].flatMap((m) => m[1].match(/(?:REQ|SEC|NFR)-\d+/g) ?? []);
    const tags = [...new Set([...lineTags, ...blockTags])].sort();
    const rel = path.relative(testsDir, f).split(path.sep).join("/");
    return {
      file: f,
      rel,
      sha: crypto.createHash("sha256").update(text).digest("hex").slice(0, 16),
      asserts: Math.max(0, rawAsserts - tautologies),
      tautologies,
      skips: (code.match(SKIP) ?? []).length,
      tags,
    };
  });

const covered = new Map();
for (const f of files) {
  if (f.tags.length === 0) continue;
  for (const id of f.tags) {
    if (!ids.has(id)) problems.push(`${f.file}: tags unknown ${id}`);
  }
  if (f.skips > 0) {
    problems.push(`${f.file}: ${f.skips} skipped/todo/xfail test(s) in a tagged file; skipped tests are not coverage`);
  }
  if (f.tautologies > 0) {
    problems.push(`${f.file}: ${f.tautologies} tautological assertion(s) ignored`);
  }
  if (f.asserts === 0) {
    problems.push(`${f.file}: tagged ${f.tags.join(",")} but contains 0 real assertions`);
    continue;
  }
  if (f.skips === 0) {
    for (const id of f.tags) covered.set(id, [...(covered.get(id) ?? []), f.file]);
  }
}

const uncovered = reqs.filter((r) => !covered.has(r.id)).map((r) => r.id);
console.log(
  `requirements: ${reqs.length}  covered: ${reqs.length - uncovered.length}  uncovered: ${uncovered.length}  test files: ${files.length}`
);
if (uncovered.length) console.log(`uncovered: ${uncovered.join(", ")}`);

if (writeBaseline) {
  const snap = Object.fromEntries(
    files.map((f) => [f.rel, { sha: f.sha, asserts: f.asserts, skips: f.skips, tags: f.tags }])
  );
  fs.mkdirSync(path.dirname(writeBaseline), { recursive: true });
  fs.writeFileSync(writeBaseline, JSON.stringify(snap, null, 2) + "\n");
  console.log(`baseline written: ${writeBaseline} (${files.length} files)`);
}

if (checkBaseline) {
  let snap;
  try {
    snap = JSON.parse(fs.readFileSync(checkBaseline, "utf8"));
  } catch (err) {
    console.error(`invalid baseline json: ${checkBaseline} (${err.message})`);
    process.exit(2);
  }
  const nowByRel = new Map(files.map((f) => [f.rel, f]));
  const nowByFull = new Map(files.map((f) => [f.file, f]));
  for (const [fileKey, before] of Object.entries(snap)) {
    const normalizedKey = fileKey.split(path.sep).join("/");
    const cur = nowByRel.get(normalizedKey) ?? nowByFull.get(fileKey);
    if (!cur) {
      problems.push(`baseline: ${fileKey} was deleted`);
      continue;
    }
    if (cur.asserts < before.asserts) {
      problems.push(`baseline: ${fileKey} lost assertions (${before.asserts} -> ${cur.asserts})`);
    }
    if (cur.skips > before.skips) {
      problems.push(`baseline: ${fileKey} gained skips (${before.skips} -> ${cur.skips})`);
    }
    if (Array.isArray(before.tags)) {
      const curSet = new Set(cur.tags);
      for (const t of before.tags) {
        if (!curSet.has(t)) {
          problems.push(`baseline: ${fileKey} lost @req tag ${t}`);
        }
      }
    }
  }
}

for (const p of problems) console.log(`PROBLEM ${p}`);
const fail = problems.length > 0 || (!allowUncovered && uncovered.length > 0);
console.log(fail ? "RESULT: FAIL" : "RESULT: PASS");
process.exit(fail ? 1 : 0);
