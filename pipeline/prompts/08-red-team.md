# 08 · Red Team v2 (Deterministic Floor + Cloudflare 6 Phases + Trail of Bits Lenses)

Input: repo at HEAD, `docs/02-spec/SPEC.md` (frozen), `docs/04-architecture/*` (as *claims to test*, not truth), `docs/00-control/guardrails.md`, previous run ledgers if any
Output: `docs/08-redteam/run-N/{floor/*, entrypoints.json, scanner-leads.json, architecture.md, coverage-ledger.json, findings.json, evidence-tiers.json, REPORT.md, FINDINGS-DETAIL.md, NEEDS-VALIDATION.md}` plus `tests/security/*.test.ts`
Gate: feeds G9.
Mechanical tools: `pipeline/tools/entrypoint-enum.mjs`, `pipeline/tools/chapman-stop.mjs` (both **BUILT and self-tested**).

Install first (see each repo's README): `cloudflare/security-audit-skill`, `trailofbits/skills` (plugins: `spec-to-code-compliance`, `sharp-edges`, `variant-analysis`, `differential-review`, `fp-check`, `insecure-defaults`, `supply-chain-risk-auditor`, `post-patch-validation`, `static-analysis`, `second-opinion`, `audit-context-building`).
**Run every sub-phase below in a fresh session or sub-agent.** If sub-agents aren't available, run the phases sequentially in separate sessions and pass only the files named.

---

## 8.0′ Orchestrator preamble

Audit this repository in **full audit mode** with `security-audit-skill`, standard profile (`deep` if it handles money, PII, or multiple tenants). Write all artifacts to `docs/08-redteam/run-N/`.
- Label every round explicitly as `RUN-N-FULL` or `RUN-N-DIFF`. **A `DIFF` round never counts toward the stop rule.**
- If a previous run exists, read its `coverage-ledger.json` and `findings.json` only to mark unexamined units and revalidate changed files (reopen stale `examined` units whose files changed).
- Do **not** modify product code in this phase — only add reproduction / bounded-stress tests under `tests/security/`.
- Execute the app **only** inside the sandbox defined in `docs/00-control/guardrails.md` (no external network). If no sandbox exists, dynamic confirmation is `needs_validation` (or T3 static proof where criteria below are met).

---

## 8.1′ Deterministic floor (BEFORE hunting — scripts, not models)

Run deterministic scanners and store raw outputs under `docs/08-redteam/run-N/floor/`:
1. **SAST:** Semgrep (`--config p/owasp-top-ten --config p/typescript`) and/or CodeQL (Trail of Bits `static-analysis`).
2. **Dependencies:** `osv-scanner --lockfile package-lock.json` or `npm audit`; Trail of Bits `supply-chain-risk-auditor` for install scripts, unpinned ranges, typosquats, and abandoned upstreams.
3. **Secrets:** `gitleaks detect` on the working tree **and git history**.
4. **DAST baseline:** OWASP ZAP baseline or Nuclei against the sandboxed **production build**, no external network.
5. **API fuzzing:** Schemathesis (or equivalent) against the OpenAPI/API contract in `SPEC.md` §7. Properties: no 5xx responses, responses match schema, unknown fields rejected.
6. **Entry-point enumerator (mandatory script):**
   ```bash
   node pipeline/tools/entrypoint-enum.mjs scan src --out docs/08-redteam/run-N/entrypoints.json
   ```
   Deterministically enumerates every `route.ts` (method × path), `"use server"` function, `middleware`/`proxy`, `page` with params/`searchParams`, form `action`/`formAction`, `process.env.*` read, `sql.raw` or string-built query, and outbound `fetch`.

Convert scanner outputs into `docs/08-redteam/run-N/scanner-leads.json` (`[{tool, rule, file, line, text}]`).
**Leads are NOT findings.** A hunter must confirm, refute, or defer each lead to `needs_validation`. If any scanner is unavailable on the host, record `NOT_VERIFIED: <tool>` in `REPORT.md` with the exact human command.

---

## 8.1 Phase 1: Reconnaissance (agent R)

Map from the **code**, not the docs: stack, entry points (starting from `entrypoints.json`), trust boundaries, authN/authZ mechanism, data stores, third-party calls, build and CI config. Diff against `docs/04-architecture/threat-model.md` and list **every divergence** (undocumented endpoints, missing controls). Write `architecture.md` and `coverage-ledger.json` (unit = subsystem × boundary × attack class, mapping every `entrypoints.json` ID into its unit's `entrypoints[]`). Run the skill's ledger validator.
Select companion attack-class files by what exists: always `WEB-PROTOCOL-AND-AUTH`, `CLIENT-SIDE`, `DATA-ISOLATION`, `RESOURCE-EXHAUSTION`, `SUPPLY-CHAIN`, plus general `ATTACK-CLASSES` (injection, access control, business logic, feature abuse, chained trust, "obvious things"). Add `AI-AND-LLM` **only** if the code calls a model. Add `CLOUD` if IaC or deploy config is present.

---

## 8.2 Phase 2: Coverage-led hunting (hunters H1…Hn) & 8.2′ Mechanical Coverage Gate

One isolated hunter per group of ledger units. Each hunter prompt contains: role, `architecture.md` verbatim, assigned unit IDs, assigned `scanner-leads.json` entries for those units, the **verbatim text** of the relevant attack-class blocks (not just their names), exclusions, and the results contract.
Each hunter works from a **concrete invariant**:
1. Name the lower-trust principal and starting capability.
2. Name the accepted value, action, state transition, or resource selector.
3. Locate the control that should reject, bind, isolate, limit, or revoke it.
4. Trace the exact path after that decision, **end to end across trust boundaries**.
5. Stop at the smallest observable effect (dummy record, wrong return, shared-resource effect).
6. State the source-level fix and the regression test.
Trail of Bits lenses applied by hunters: **sharp-edges** (dangerous defaults, footgun APIs, fail-open config, boolean traps), **variant-analysis** (for every candidate, grep the codebase for the same pattern), **insecure-defaults**.

**8.2′ Mechanical coverage gate (BEFORE LLM critics):**
Run the deterministic script check — never ask a model whether the ledger is complete:
```bash
node pipeline/tools/entrypoint-enum.mjs check-ledger \
  docs/08-redteam/run-N/entrypoints.json \
  docs/08-redteam/run-N/coverage-ledger.json
```
Every item in `entrypoints.json` MUST appear in `coverage-ledger.json` as `examined` (with a hunter ID) or `excluded` (with a written reason).
Only **after** the script gate passes, spawn fresh **coverage critics** to hunt for gaps the enumerator cannot see (multi-step business logic, cross-unit state machines, chained trust). Run additional waves until critics find no material gap or the budget in `budgets.json` is hit.

---

## 8.3′ Phase 3: Candidate validation (verifiers V — fresh, cross-model where available)

For each unique candidate: "You did not write this. **Try to refute it.**"
- Candidate verifiers (V) MUST use a **different model family** from the hunters where available (Trail of Bits `second-opinion` can route review to another model family). Record both `hunterModelFamily` and `verifierModelFamily` in `docs/08-redteam/run-N/evidence-tiers.json`. If only one family is available, set `"singleModelFamily": true`, record `NOT_VERIFIED: single-model-family` in `REPORT.md` and `docs/gate-ledger.jsonl`, and explicitly note that stop-rule estimates are optimistic.
- The verifier must re-read every cited location, re-run any decisive check, and search for controls the hunter missed (framework default, middleware, DB constraint, schema validation, CSP). Apply `fp-check` gates.
- Verdicts: `confirmed` (meets T1, T2, or T3 evidence criteria below), `needs_validation` (name the **single** missing fact), `rejected` (write why, so future runs skip it).

---

## 8.4′ Evidence tiers & reproduction tests (sidecar `evidence-tiers.json`)

Write the evidence tier for every `confirmed` finding into `docs/08-redteam/run-N/evidence-tiers.json` (conforming to `pipeline/schemas/evidence-tiers.schema.json`). Do **not** alter `security-audit-skill`'s `findings.json` schema.

| Tier | Required evidence | Typical classes | Severity ceiling |
|---|---|---|---|
| **T1 Executed** | Deterministic test in `tests/security/<id>-<slug>.test.ts` (tagged `// @req SEC-…` and `// @finding F-nn`), real DB, no mocks of the vulnerable component, fixed clock/seed, fails on current commit with the vulnerable assertion | IDOR, injection, XSS, open redirect, mass assignment, auth bypass | none |
| **T2 Bounded stress** | Repeated run in sandbox (**≥20 seeds or iterations**) showing invariant violation or resource budget crossing in ≥k runs, failure rate recorded, and measured cost (ms, MB, queries) compared against `SPEC.md` §7/§8 budget. Committed harness under `tests/security/` | Races, double-spend, unbounded work, ReDoS, amplification, resource exhaustion | none (failure rate stated) |
| **T3 Static proof** | Complete source trace **plus** explicit written list of controls checked and found absent (middleware, schema, DB constraint, CSP, framework default), confirmed by **≥2 independent verifiers** | Headers, config, dead-code paths, issues requiring unavailable infrastructure | **Medium** unless later reproduced dynamically |

- `needs_validation` remains reserved for a single named unknown fact.
- **Resource-exhaustion findings default to T2:** state the input size, measured cost (ms, MB, queries), failure rate across ≥20 runs, and the exact budget from `SPEC.md` it exceeds.

---

## 8.5 Phase 4: Structured output

Write `findings.json` to `security-audit-skill`'s schema (severity from real impact: who can do what to whom, with what precondition). Run `validate-findings.cjs`. Discard malformed agent output — do not silently repair it.

## 8.6 Phase 5: Independent record verification (fresh agents)

Re-check every final claim against source. Any substantive edit goes to yet another fresh verifier.

## 8.7 Phase 6: Report

Assemble `REPORT.md`, `FINDINGS-DETAIL.md`, and `NEEDS-VALIDATION.md` from verified records only. `REPORT.md` MUST explicitly state:
- Which rounds were `FULL` and which were `DIFF`
- Hunter and verifier model families (or `NOT_VERIFIED: single-model-family`)
- Confirmed findings grouped by evidence tier (`T1`, `T2`, `T3`)
- Scanner leads disposition (confirmed / refuted / `needs_validation`)
- Chapman capture–recapture estimate (once ≥2 FULL rounds exist) with the optimistic-bound caveat

## 8.8 Trail of Bits spec-to-code pass (separate agent)

Using `SPEC.md` SEC/NFR requirements and the threat model as the specification, run `spec-to-code-compliance`. One check per SEC requirement: find the implementing code, try to refute any divergence, and cite lines. Divergences become candidates entering `8.3′`.

## 8.9 Always-check list (the "obvious things")

- [ ] Every route/action: authn present? authz scoped **in the query**? (IDOR on every `:id`)
- [ ] Mass assignment: are request bodies spread into `db.update/insert`?
- [ ] SQL built from strings; `sql.raw`; dynamic `ORDER BY`/column names
- [ ] `dangerouslySetInnerHTML`, `href={userInput}` (`javascript:` URLs), unvalidated `redirect()`, open redirect via `next=`
- [ ] SSRF in any server-side fetch with user-influenced URL; DNS-rebinding and redirects
- [ ] CSRF on cookie-authed mutations; server actions origin checks; CORS wildcards with credentials
- [ ] Cookie flags; session fixation; logout invalidation; password reset token entropy, expiry, and single-use; user enumeration via timing or message
- [ ] Rate limits on login, signup, reset, expensive endpoints; limit bypass via headers (`X-Forwarded-For`)
- [ ] Unbounded: pagination, body size, upload size, array lengths, regex (ReDoS), JSON depth, query cost, concurrent jobs
- [ ] Errors/logs leaking secrets, SQL, stack traces, tokens, PII; secrets in client bundle (`NEXT_PUBLIC_*`), in git history, in source maps
- [ ] Race conditions on balance/quota/uniqueness; replay of idempotent-intended actions
- [ ] Caches/ISR/`fetch` caching keyed without user identity (cross-user bleed); shared module-level state in server code
- [ ] File upload: type sniffing, path traversal, SVG scripts, `Content-Disposition`
- [ ] Dependencies: advisories, install scripts, typosquats, unpinned ranges, abandoned packages; CI secrets exposure
- [ ] Security headers and CSP effectiveness (test with a real injected payload, not just header presence)
- [ ] Debug endpoints, seed data, or default credentials left in production build; `/api/health` information leakage
- [ ] AI/LLM (only if present): prompt injection from stored user content, tool-call authority, output rendered as HTML/markdown links, cross-user context leakage, secret exfiltration, cost/token abuse

---

## 8.10′ Rounds and capture–recapture stop rule

1. **Round 1 (`RUN-1-FULL`):** FULL audit.
2. Patch confirmed findings (`09`).
3. **Round 2 (`RUN-2-FULL`):** **FULL** audit again on a **different hunter partition and ledger order**, preferably a **different model family**. Prior ledger marks unexamined units only; stale `examined` units whose files changed are reopened.
4. If Round 2 yields new confirmed findings: Patch (`09`), then **Round 3 (`RUN-3-FULL`)**. If Round 2 yields 0 new confirmed findings: run **Round 3 (`RUN-3-DIFF`)** on patched files and their callers.
5. Compute the Chapman capture–recapture estimate mechanically from two independent FULL rounds:
   ```bash
   node pipeline/tools/chapman-stop.mjs --nA <nA> --nB <nB> --m <m> \
     --round-type <FULL|DIFF> --new-findings <k> --full-rounds <r>
   ```
   (`N̂ = ((nA+1)(nB+1))/(m+1) − 1`; expected remaining = `max(0, N̂ − |A ∪ B|)`; if `m = 0`, report `"no estimate"`).
6. **Stop** ONLY when `chapman-stop.mjs` returns `DECISION: STOP` (a `FULL` round yielded 0 new confirmed findings **and** expected remaining `≤ 1`), OR `DECISION: STOP_BUDGET_CAP` (after 3 FULL rounds, printing the estimate and placing remainder in `NEEDS-VALIDATION.md`).
7. State verbatim in `REPORT.md`: *The Chapman estimator assumes independent hunts and equally findable bugs. Hunters from one model family are correlated and hard bugs differ in detectability, so this estimate is an optimistic bound.*

## Done when
- [ ] `entrypoint-enum.mjs check-ledger` exits 0 (`entrypoints.json ⊆ coverage-ledger.json`, script output attached)
- [ ] Every entry in `scanner-leads.json` is confirmed, refuted, or carried to `needs_validation`
- [ ] Ledger validator and findings validator (`validate-findings.cjs`) both pass
- [ ] Every `confirmed` finding has an entry in `evidence-tiers.json` (`T1`, `T2`, or `T3`), with failing repro test (T1) or bounded stress harness (T2) committed under `tests/security/`
- [ ] Every `rejected` finding states its disproof
- [ ] `REPORT.md` labels `FULL` vs `DIFF` rounds, verifier model family (or `NOT_VERIFIED`), and Chapman estimate (once ≥2 FULL rounds exist)

NEVER: report a `DIFF` round as proof the codebase is clean. Never turn a scanner lead into a finding without an end-to-end trace. Never state "no vulnerabilities".
