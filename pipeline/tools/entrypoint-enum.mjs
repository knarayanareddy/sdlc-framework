#!/usr/bin/env node
// entrypoint-enum: deterministic attack-surface enumerator + coverage-ledger subset gate
// for Phase 08 Red Team v2 (v2-08 §8.1' item 6 & §8.2' / R-08).
//
// Usage:
//   node pipeline/tools/entrypoint-enum.mjs scan <srcDir> [--out <entrypoints.json>]
//   node pipeline/tools/entrypoint-enum.mjs check-ledger <entrypoints.json> <coverage-ledger.json>
import fs from "node:fs";
import path from "node:path";

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"];
const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

function flagValue(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".") || e.name === ".next") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (CODE_EXT.test(e.name)) out.push(p);
  }
  return out.sort();
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function deriveAppRoute(relPosix) {
  // Convert e.g. app/api/items/[id]/route.ts -> /api/items/[id]
  const withoutPrefix = relPosix.replace(/^(?:src\/)?app\//, "");
  const dir = path.posix.dirname(withoutPrefix);
  if (dir === ".") return "/";
  // Strip route groups like (marketing)
  const segments = dir.split("/").filter((s) => !(s.startsWith("(") && s.endsWith(")")));
  return "/" + segments.join("/");
}

function scanDirectory(srcDir) {
  const files = walk(srcDir);
  const entrypoints = [];
  const seenIds = new Set();

  const add = (item) => {
    let id = item.id;
    if (seenIds.has(id)) {
      id = `${item.id}@L${item.line}`;
    }
    seenIds.add(id);
    entrypoints.push({ ...item, id });
  };

  for (const absFile of files) {
    const rel = path.relative(srcDir, absFile).split(path.sep).join("/");
    const base = path.basename(absFile);
    const text = fs.readFileSync(absFile, "utf8");

    // 1. Next.js route handlers (method x path)
    if (/^route\.(ts|tsx|js|jsx|mjs)$/.test(base)) {
      const routePath = deriveAppRoute(rel);
      const foundMethods = new Set();
      for (const method of HTTP_METHODS) {
        const fnRe = new RegExp(
          `export\\s+(?:async\\s+)?(?:function|const|let|var)\\s+${method}\\b|export\\s*\\{[^}]*\\b${method}\\b[^}]*\\}`,
          "g"
        );
        const m = fnRe.exec(text);
        if (m) {
          foundMethods.add(method);
          add({
            id: `route:${method}:${routePath}`,
            kind: "route",
            file: rel,
            line: lineNumberAt(text, m.index),
            detail: `${method} ${routePath}`,
          });
        }
      }
      if (foundMethods.size === 0) {
        add({
          id: `route:UNKNOWN:${routePath}`,
          kind: "route",
          file: rel,
          line: 1,
          detail: `route handler ${routePath}`,
        });
      }
    }

    // 2. Middleware / Next.js 16 proxy
    if (/^(?:middleware|proxy)\.(ts|js|mjs)$/.test(base)) {
      add({
        id: `middleware:${rel}`,
        kind: "middleware",
        file: rel,
        line: 1,
        detail: base,
      });
    }

    // 3. "use server" module or inline server actions
    const topDirective = /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use server["']\s*;?/m.exec(text);
    if (topDirective && topDirective.index < 500) {
      const exportRe = /export\s+(?:async\s+)?(?:function|const)\s+([A-Za-z0-9_$]+)/g;
      let matched = false;
      for (const m of text.matchAll(exportRe)) {
        matched = true;
        add({
          id: `server-action:${rel}:${m[1]}`,
          kind: "server-action",
          file: rel,
          line: lineNumberAt(text, m.index ?? 0),
          detail: `export ${m[1]}`,
        });
      }
      if (!matched) {
        add({
          id: `server-action:${rel}`,
          kind: "server-action",
          file: rel,
          line: lineNumberAt(text, topDirective.index),
          detail: '"use server" module',
        });
      }
    } else {
      for (const m of text.matchAll(/["']use server["']\s*;?/g)) {
        add({
          id: `server-action:${rel}:L${lineNumberAt(text, m.index ?? 0)}`,
          kind: "server-action",
          file: rel,
          line: lineNumberAt(text, m.index ?? 0),
          detail: 'inline "use server" action',
        });
      }
    }

    // 4. Pages with dynamic route params or searchParams
    if (/^page\.(ts|tsx|js|jsx)$/.test(base)) {
      const hasDynamicSeg = /\[[^\]]+\]/.test(rel);
      const readsParams = /\b(searchParams|params)\b/.test(text);
      if (hasDynamicSeg || readsParams) {
        const routePath = deriveAppRoute(rel);
        add({
          id: `dynamic-page:${routePath}`,
          kind: "dynamic-page",
          file: rel,
          line: 1,
          detail: `${routePath}${readsParams ? " (reads params/searchParams)" : ""}`,
        });
      }
    }

    // 5. Form actions (<form action=...> or formAction=...)
    for (const m of text.matchAll(/<form\b[^>]*\baction\s*=\s*([^\s>]+)|\bformAction\s*=\s*([^\s>]+)/g)) {
      add({
        id: `form-action:${rel}:L${lineNumberAt(text, m.index ?? 0)}`,
        kind: "form-action",
        file: rel,
        line: lineNumberAt(text, m.index ?? 0),
        detail: (m[1] ?? m[2] ?? "action").slice(0, 80),
      });
    }

    // 6. process.env.* reads
    const envSeenInFile = new Set();
    for (const m of text.matchAll(/\bprocess\.env(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[["']([^"']+)["']\])/g)) {
      const name = m[1] ?? m[2];
      const key = `${name}:${lineNumberAt(text, m.index ?? 0)}`;
      if (envSeenInFile.has(key)) continue;
      envSeenInFile.add(key);
      add({
        id: `env-read:${name}:${rel}:L${lineNumberAt(text, m.index ?? 0)}`,
        kind: "env-read",
        file: rel,
        line: lineNumberAt(text, m.index ?? 0),
        detail: `process.env.${name}`,
      });
    }

    // 7. sql.raw or string-built SQL queries
    for (const m of text.matchAll(/\bsql\.raw\s*\(/g)) {
      add({
        id: `raw-sql:${rel}:L${lineNumberAt(text, m.index ?? 0)}`,
        kind: "raw-sql",
        file: rel,
        line: lineNumberAt(text, m.index ?? 0),
        detail: "sql.raw(...)",
      });
    }
    for (const m of text.matchAll(
      /(?:`[^`]*\b(?:SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b[^`]*\$\{|["'][^"']*\b(?:SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b[^"']*["']\s*\+)/gi
    )) {
      // Ignore parameterized Drizzle sql`...` tagged templates
      const before = text.slice(Math.max(0, (m.index ?? 0) - 8), m.index ?? 0);
      if (/\bsql\s*$/.test(before)) continue;
      add({
        id: `raw-sql:${rel}:L${lineNumberAt(text, m.index ?? 0)}`,
        kind: "raw-sql",
        file: rel,
        line: lineNumberAt(text, m.index ?? 0),
        detail: "string-built SQL query",
      });
    }

    // 8. Outbound fetch() calls
    for (const m of text.matchAll(/(?<![.\w])fetch\s*\(/g)) {
      add({
        id: `outbound-fetch:${rel}:L${lineNumberAt(text, m.index ?? 0)}`,
        kind: "outbound-fetch",
        file: rel,
        line: lineNumberAt(text, m.index ?? 0),
        detail: "fetch(...)",
      });
    }
  }

  return entrypoints;
}

function checkLedger(entrypointsPath, ledgerPath) {
  if (!fs.existsSync(entrypointsPath)) {
    console.error(`entrypoints file not found: ${entrypointsPath}`);
    process.exit(2);
  }
  if (!fs.existsSync(ledgerPath)) {
    console.error(`coverage ledger not found: ${ledgerPath}`);
    process.exit(2);
  }
  const epRaw = JSON.parse(fs.readFileSync(entrypointsPath, "utf8"));
  const entrypoints = Array.isArray(epRaw) ? epRaw : epRaw.entrypoints ?? [];
  const ledgerRaw = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
  const units = Array.isArray(ledgerRaw) ? ledgerRaw : ledgerRaw.units ?? ledgerRaw.entries ?? [];

  const byEntrypoint = new Map();
  for (const u of units) {
    const keys = [];
    if (typeof u.id === "string") keys.push(u.id);
    if (typeof u.unitId === "string") keys.push(u.unitId);
    if (typeof u.entrypointId === "string") keys.push(u.entrypointId);
    if (Array.isArray(u.entrypoints)) {
      for (const e of u.entrypoints) if (typeof e === "string") keys.push(e);
    }
    for (const k of keys) byEntrypoint.set(k, u);
  }

  const problems = [];
  let covered = 0;

  for (const ep of entrypoints) {
    const unit = byEntrypoint.get(ep.id);
    if (!unit) {
      problems.push(`missing from coverage-ledger: ${ep.id} (${ep.file}:${ep.line})`);
      continue;
    }
    const status = unit.status;
    if (status === "examined") {
      const hunter = unit.hunterId ?? unit.hunter ?? unit.examinedBy;
      if (typeof hunter !== "string" || hunter.trim().length === 0) {
        problems.push(`${ep.id}: marked 'examined' without a hunterId`);
      } else {
        covered++;
      }
    } else if (status === "excluded") {
      const reason = unit.reason ?? unit.exclusionReason;
      if (typeof reason !== "string" || reason.trim().length === 0) {
        problems.push(`${ep.id}: marked 'excluded' without a written reason`);
      } else {
        covered++;
      }
    } else {
      problems.push(`${ep.id}: status is '${String(status)}' (must be 'examined' or 'excluded')`);
    }
  }

  console.log(`entrypoints: ${entrypoints.length}  covered: ${covered}  uncovered: ${entrypoints.length - covered}`);
  for (const p of problems) console.log(`PROBLEM ${p}`);
  const fail = problems.length > 0;
  console.log(fail ? "RESULT: FAIL" : "RESULT: PASS");
  process.exit(fail ? 1 : 0);
}

const argv = process.argv.slice(2);
const cmd = argv[0];

if (cmd === "scan") {
  const srcDir = argv[1] ?? "src";
  if (!fs.existsSync(srcDir)) {
    console.error(`source directory not found: ${srcDir}`);
    process.exit(2);
  }
  const outPath = flagValue(argv, "--out");
  const entrypoints = scanDirectory(srcDir);
  const payload = {
    scannedDir: srcDir,
    generatedAt: new Date().toISOString(),
    count: entrypoints.length,
    entrypoints,
  };
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
    console.log(`enumerated ${entrypoints.length} entrypoint(s) -> ${outPath}`);
  } else {
    console.log(JSON.stringify(payload, null, 2));
  }
  process.exit(0);
}

if (cmd === "check-ledger") {
  const epPath = argv[1];
  const ledgerPath = argv[2];
  if (!epPath || !ledgerPath) {
    console.error("Usage: entrypoint-enum.mjs check-ledger <entrypoints.json> <coverage-ledger.json>");
    process.exit(2);
  }
  checkLedger(epPath, ledgerPath);
}

console.error("Usage: entrypoint-enum.mjs <scan|check-ledger> ...");
process.exit(2);
