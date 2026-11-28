#!/usr/bin/env node
// Self-test for pipeline/tools/entrypoint-enum.mjs
// Run: node pipeline/tools/entrypoint-enum.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tool = path.join(path.dirname(new URL(import.meta.url).pathname), "entrypoint-enum.mjs");
const runTool = (args) => spawnSync("node", [tool, ...args], { encoding: "utf8" });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "epenum-"));
const srcDir = path.join(dir, "src");
const results = [];

function check(name, cond, detail = "") {
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond && detail) console.log(detail);
  results.push(cond);
}

try {
  fs.mkdirSync(path.join(srcDir, "app", "api", "items", "[id]"), { recursive: true });
  fs.mkdirSync(path.join(srcDir, "app", "items", "[id]"), { recursive: true });
  fs.mkdirSync(path.join(srcDir, "lib"), { recursive: true });

  fs.writeFileSync(
    path.join(srcDir, "app", "api", "items", "[id]", "route.ts"),
    `import { sql } from "drizzle-orm";\nexport async function GET() { const q = sql.raw("SELECT * FROM items"); return fetch("https://api.example.com"); }\nexport const DELETE = async () => new Response(null);\n`
  );
  fs.writeFileSync(
    path.join(srcDir, "middleware.ts"),
    `export function middleware() { return process.env.AUTH_SECRET; }\n`
  );
  fs.writeFileSync(
    path.join(srcDir, "app", "items", "[id]", "page.tsx"),
    `export default function Page({ params }: { params: { id: string } }) { return <form action={submitItem}></form>; }\n`
  );
  fs.writeFileSync(
    path.join(srcDir, "lib", "actions.ts"),
    `"use server";\nexport async function createItem(name: string) { const raw = \`SELECT * FROM items WHERE name = '\${name}'\`; return raw; }\n`
  );

  const epOut = path.join(dir, "entrypoints.json");
  let r = runTool(["scan", srcDir, "--out", epOut]);
  check("scan succeeds and writes entrypoints.json", r.status === 0 && fs.existsSync(epOut), r.stdout + r.stderr);

  const eps = JSON.parse(fs.readFileSync(epOut, "utf8")).entrypoints;
  const kinds = new Set(eps.map((e) => e.kind));
  const ids = eps.map((e) => e.id);

  for (const k of ["route", "middleware", "server-action", "dynamic-page", "form-action", "env-read", "raw-sql", "outbound-fetch"]) {
    check(`enumerator detects '${k}'`, kinds.has(k), `found kinds: ${[...kinds].join(", ")}`);
  }
  check("route enumerates both GET and DELETE on /api/items/[id]", ids.includes("route:GET:/api/items/[id]") && ids.includes("route:DELETE:/api/items/[id]"), ids.join("\n"));

  // Full coverage ledger passes (mix of examined with hunterId and excluded with reason)
  const goodLedger = path.join(dir, "good-ledger.json");
  fs.writeFileSync(
    goodLedger,
    JSON.stringify({
      units: [
        { id: "U-1", status: "examined", hunterId: "H-1", entrypoints: ids.slice(0, -1) },
        { id: ids[ids.length - 1], status: "excluded", reason: "static build-time env read only" },
      ],
    })
  );
  r = runTool(["check-ledger", epOut, goodLedger]);
  check("check-ledger passes when all entrypoints are examined or excluded with reason", r.status === 0 && r.stdout.includes("RESULT: PASS"), r.stdout + r.stderr);

  // Missing entrypoint fails
  const missingLedger = path.join(dir, "missing-ledger.json");
  fs.writeFileSync(
    missingLedger,
    JSON.stringify({ units: [{ id: "U-1", status: "examined", hunterId: "H-1", entrypoints: ids.slice(1) }] })
  );
  r = runTool(["check-ledger", epOut, missingLedger]);
  check("check-ledger fails when an entrypoint is omitted", r.status === 1 && r.stdout.includes("missing from coverage-ledger:"), r.stdout + r.stderr);

  // Examined without hunterId fails
  const noHunterLedger = path.join(dir, "no-hunter.json");
  fs.writeFileSync(
    noHunterLedger,
    JSON.stringify({ units: [{ id: "U-1", status: "examined", entrypoints: ids }] })
  );
  r = runTool(["check-ledger", epOut, noHunterLedger]);
  check("check-ledger fails when examined unit has no hunterId", r.status === 1 && r.stdout.includes("without a hunterId"), r.stdout + r.stderr);

  // Excluded without reason fails
  const noReasonLedger = path.join(dir, "no-reason.json");
  fs.writeFileSync(
    noReasonLedger,
    JSON.stringify({ units: [{ id: "U-1", status: "excluded", entrypoints: ids }] })
  );
  r = runTool(["check-ledger", epOut, noReasonLedger]);
  check("check-ledger fails when excluded unit has no reason", r.status === 1 && r.stdout.includes("without a written reason"), r.stdout + r.stderr);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

const failed = results.filter((x) => !x).length;
console.log(failed === 0 ? `\nall ${results.length} behaviours as expected` : `\n${failed} unexpected result(s)`);
process.exit(failed === 0 ? 0 : 1);
