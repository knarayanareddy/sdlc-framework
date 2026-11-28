# Autonomous Build Pipeline (v2): Guardrails → Research → Spec → Design/Arch → Test → Build → QA → Red Team → Patch → Release → Deploy → Eval

This folder is the operating manual (`pipeline/VERSION`: `2.0.0`).
- `prompts/` holds one copy-paste prompt per phase (`00-orchestrator`, `00-guardrails`, `01`–`12`).
- `templates/` holds the spec and decision-digest skeletons (`SPEC.template.md`, `DECISION-DIGEST.template.md`).
- `schemas/` holds strict JSON Schemas for state, budgets, gate-ledger entries, research extracts, and red-team evidence tiers.
- `tools/` holds **executable, self-tested mechanical gate tools** (zero external dependencies; Node.js ≥20).

---

## 1. Does the original red-team prompt work?

**As a seed, yes. As the only mechanism, no.** Checked against `cloudflare/security-audit-skill` (6 phases, validators, OS sandbox requirement, and its note that a single run finds roughly half of what repeated runs find) and `trailofbits/skills` (`spec-to-code-compliance`, `sharp-edges`, `variant-analysis`, `differential-review`, `fp-check`, `insecure-defaults`, `supply-chain-risk-auditor`, `post-patch-validation`, plus companion plugins `second-opinion`, `static-analysis`, `mutation-testing`, `property-based-testing`, `testing-handbook-skills`, `agentic-actions-auditor`, `audit-context-building`):

| What the seed prompt does well | Why it works |
|---|---|
| Names real skills and real attack-class companion files | Gives the agent a concrete method instead of "find vulns" |
| "Trace every untrusted datum end-to-end across trust boundaries" | Invariant-first method used by both toolkits |
| "Prove each finding with a deterministic reproduction test" | Best single control against hallucinated findings |
| Adds Trail of Bits post-patch validation | Catches incomplete fixes and regressions |

| Gap in a single-context seed (and in v1) | Consequence | Fix in v2 (`08`, `09`, `12`, `tools/`) |
|---|---|---|
| Hunter, verifier, and patcher share one context | Disproof is theatre; author grades their own homework | Fresh sub-agents per phase + **different model family** where available (`second-opinion`, else `NOT_VERIFIED: single-model-family`) |
| No spec or threat model to verify against | `spec-to-code-compliance` has no contract | Frozen `SPEC.md` (`02`) and threat model (`04`) are mandatory inputs |
| Optional scanners & LLM-only coverage checks | Shared LLM blind spots miss whole bug classes and endpoints | Required **deterministic floor** (Semgrep/CodeQL, osv/audit, gitleaks, ZAP/Nuclei, Schemathesis) + scripted **`entrypoint-enum.mjs`** subset gate |
| "Deterministic repro test or `needs_validation`" | Races, resource exhaustion, and config flaws die in `needs_validation` | Sidecar **`evidence-tiers.json`**: T1 Executed, T2 Bounded stress (≥20 seeds + measured cost vs spec budget), T3 Static proof (2 verifiers, Medium ceiling) |
| Diff-only Round 2 satisfied v1's stop rule | A diff-only round cannot see unpatched code, so it reports 0 by construction | Explicit **`RUN-N-FULL` vs `RUN-N-DIFF`** rounds; Round 2 is **FULL** on a new partition/order; stop governed by **`chapman-stop.mjs`** (FULL with 0 new + remaining ≤ 1, or 3 FULL rounds) |
| Unmeasured effectiveness | "0 findings" is uninterpretable without recall data | Phase **`12`** planted-bug calibration on throwaway branch (`recall < 0.7` or any applicable class at `0` → `"red team inconclusive"`) |

> **Honest posture (Rule 4 — no claim without evidence):** v1 previously claimed "6/10 → 9/10" without measurement. v2 removes unmeasured ratings; empirical red-team effectiveness is established only by running Phase `12` planted-bug calibration against a given `pipeline/VERSION`.

---

## 2. Pipeline shape (v2)

```
 BRIEF
   │
 [00 Guardrails + control plane]  ──► pipeline threat model, sandbox profile, budgets.json,
   │  GATE G0                         protected-paths.txt, hash-chained docs/gate-ledger.jsonl
   ▼
 [01 Research (quarantined)]  ──► Stage A Reader (web only, NO shell/write, JSON only)
   │                              → Stage B/C quote-verify.mjs (snapshots + substring check)
   │  GATE G1: ≥5 incumbents & ≥10 VERIFIED quotes (≥3 domains), not-found rate ≤20%
   ▼
 [02 Spec] ──► SPEC.md (REQ/SEC/NFR-nnn, EARS, GWT, info-flow, numeric budgets, slices)
   │  GATE G2: trace-check (11 weasel terms, ID format); fresh testability review
   ├──► [H1 Decision Digest] (non-blocking 1-page summary; unreviewed items go to FINAL-REPORT)
   ▼
 [03 Design + UX + SPIKE]  ║  [04 Architecture + Threat model]   (parallel, both read SPEC)
   │  G3: rendered spike   ║    G4: abuse cases, authz matrix,
   │      360/1280, cross- ║        numeric limits, install-script allowlist
   │      model review     ║
   └──────────┬────────────┘
              ▼
         [FZ Spec Freeze]  ──► spec-freeze.mjs (SHA-256 baseline; edits need CHANGES.md + tests)
              ▼
 [05 Test strategy + scaffold] ──► red baseline + trace-check --baseline docs/05-test/baseline.json
   │  GATE G5: 0 uncovered REQs, 0 skips, 0 tautologies, baseline frozen, walking skeleton green
   ▼
 [06 Build in vertical slices] ◄────────────────────┐
   │  per slice: red → green → refactor →           │ max 3 repair loops + per-slice budget cap
   │  tripwire.sh (SAST, secrets, osv, baseline,    │
   │  spec-freeze, protected-paths, incremental     │
   │  Stryker mutation) + fresh diff review on      │
   │  boundary slices → commit                      │
   ▼                                                │
 [07 QA / Verification sweep] (fresh, cross-model) ─┘ blockers/majors go back to 06
   │  GATE G7: clean-room, 3× flake, compliance, canary matrix, DAST baseline, API fuzz, mutation
   ▼
 [08 Red team v2]  floor → entrypoint-enum → hunt → cross-model verify → T1/T2/T3 → report
   │
 [09 Patch + post-patch validation] (fresh, cross-model) ──► fixes must kill their own mutants
   │  Rounds: FULL → patch → FULL (new partition) → FULL or DIFF; chapman-stop.mjs
   │  GATE G9: FULL round 0 new + remaining ≤ 1 (or 3 FULL rounds)
   ▼
 [10 Release readiness + handoff] ──► build, /api/health, ledger verify, SBOM, FINAL-REPORT.md
   │  GATE G10
   ▼
 [11 Deploy + post-deploy verification] ──► buildId identity, staging ×3 smoke, real headers/CSP,
   │  GATE G11                              rollback drill, migration safety, synthetic alert test
   ▼
 [12 Pipeline evaluation + calibration] ──► raw metrics.json, planted-bug calibration (per VERSION),
      GATE G12                              retro.md, evidence-linked prompt-changes.md
```

---

## 3. Operating rules & enforcement (prose → mechanical)

1. **Artifacts are the interface.** Each phase reads files from `docs/` and writes files to `docs/`. No phase relies on chat memory.
2. **Builder ≠ verifier (and cross-model where available).** Phases `07`, `08`, `09`, `03` G3 review, `06` boundary-slice differential reviews, and every disproof step run in fresh contexts with logged file manifests (`filesGivenToVerifier[]`), using a different model family where available (else explicit `NOT_VERIFIED: single-model-family`).
3. **Every gate is mechanical where possible.** Never accept "looks good" or self-reports — the orchestrator runs commands via `gate-ledger.mjs run`.
4. **No claim without evidence.** Research quotes are substring-verified against stored snapshots (`quote-verify.mjs`). Findings carry T1/T2/T3 evidence tiers. UX claims require rendered screenshots (including the Phase `03` design spike).
5. **Decide, don't ask — with a non-blocking checkpoint.** Ambiguities are logged in `docs/00-intake/assumptions.md`; after G2, `docs/02-spec/decision-digest.md` gives humans a cheap, non-blocking override point (`unreviewed` decisions surface in `FINAL-REPORT.md`).
6. **Bounded loops & budgets.** Repair ≤3 per defect, red-team FULL rounds ≤3, and per-phase/per-slice token/time/tool caps in `docs/00-control/budgets.json`. Escalate to `docs/blockers.md`.
7. **Schema-validated state & tamper-evident ledger.** `docs/progress.json` conforms to `pipeline/schemas/progress.schema.json`; `docs/gate-ledger.jsonl` is append-only and SHA-256 hash-chained.
8. **Fail closed.** If a tool, sandbox, browser, staging host, or second model family is unavailable, record `NOT_VERIFIED` with the exact command a human should run — never `passed`.

| Rule | v1 enforcement | v2 enforcement | Tool / Status |
|---|---|---|---|
| Every requirement has a real test | regex on `@req` text | Standalone comment-line tag + real uncommented non-tautological assertion + 0 skips | `tools/trace-check.mjs` (**BUILT & self-tested**) |
| Never weaken or delete a test | prose | `--check-baseline` + `protected-paths-check.mjs` + OS write-deny (where host supports) | `trace-check.mjs`, `protected-paths-check.mjs` (**BUILT & self-tested**); OS write-deny host-dependent |
| Gates aren't passed from memory | prose | Hash-chained `gate-ledger.jsonl` written via `gate-ledger.mjs run` | `tools/gate-ledger.mjs` (**BUILT & self-tested**) |
| Spec does not drift silently | prose | Content-hashed freeze requiring `CHANGES.md` + `Affected tests:` | `tools/spec-freeze.mjs` (**BUILT & self-tested**) |
| Every research quote is real | URL string | Stored snapshots + whitespace/Unicode normalized substring match + ≤20% `not-found` cap | `tools/quote-verify.mjs` (**BUILT & self-tested**) |
| Coverage ledger covers attack surface | LLM critic only | Script-enumerated `entrypoints.json ⊆ coverage-ledger.json` before LLM critics | `tools/entrypoint-enum.mjs` (**BUILT & self-tested**) |
| Red team ran enough rounds | "diff round yields 0" | FULL/FULL/FULL-or-DIFF + Chapman capture–recapture + Phase `12` recall calibration | `tools/chapman-stop.mjs` (**BUILT & self-tested**); calibration prompt in `12` |
| Research text can't steer tool agents | nothing | Stage A Reader has web tools ONLY (no shell/file write), JSON-only schema validated | Schema check in `quote-verify.mjs` (**BUILT**); tool restriction enforced by host platform |
| Security & mutation checked while building | builder self-review | Per-slice `tripwire.sh` + incremental Stryker + fresh boundary differential review | `tools/tripwire.sh` (**BUILT & self-tested**); external scanners (`semgrep`, `gitleaks`, `stryker`) installed in project |
| Verifier is truly independent | fresh context only | Fresh context + logged `filesGivenToVerifier[]` + different model family (or `NOT_VERIFIED`) | Logged in `gate-ledger.mjs` (**BUILT**); cross-model routing depends on host |

---

## 4. Mechanical tools in `pipeline/tools/`

Verify all tools before running a pipeline:
```bash
node pipeline/tools/run-selftests.mjs
# or from repo root:
npm run test:pipeline
```

| Script | Purpose | Self-test |
|---|---|---|
| `trace-check.mjs` | Spec lint (3-digit IDs, 11 weasel words), standalone `@req` tags, comment-stripped real assertions, tautology & skip rejection, `--baseline` / `--check-baseline` | `trace-check.selftest.mjs` |
| `gate-ledger.mjs` | Append-only SHA-256 hash-chained `docs/gate-ledger.jsonl` (`init`, `run`, `record`, `verify`) | `gate-ledger.selftest.mjs` |
| `quote-verify.mjs` | Phase `01` Stage A schema validation, Stage B HTTP snapshot capture (`--fetch`), Stage C normalized substring quote check & >20% `not-found` fail gate | `quote-verify.selftest.mjs` |
| `spec-freeze.mjs` | SHA-256 freeze of `SPEC.md` (`freeze`) and drift detection requiring `CHANGES.md` + `Affected tests:` (`verify`) | `spec-freeze.selftest.mjs` |
| `entrypoint-enum.mjs` | Deterministic Next.js/TS attack-surface scan (`route.ts`, `"use server"`, `middleware`/`proxy`, dynamic pages, form actions, `process.env`, raw SQL, `fetch`) + `check-ledger` subset gate | `entrypoint-enum.selftest.mjs` |
| `chapman-stop.mjs` | Capture–recapture stop-rule calculator (`N̂ = ((nA+1)(nB+1))/(m+1) − 1`), enforces FULL-only stop, 3-FULL cap, and optimistic-bound caveat | `chapman-stop.selftest.mjs` |
| `protected-paths-check.mjs` | Git-diff enforcement verifying build agents did not modify/delete/rename existing `tests/**`, `pipeline/tools/**`, `docs/gate-ledger.jsonl`, `docs/progress.json`, `docs/00-control/**`, or `docs/05-test/baseline.json` | `protected-paths-check.selftest.mjs` |
| `tripwire.sh` | Per-slice deterministic check runner (types, lint, build, trace-baseline, spec-freeze, protected-paths, SAST, secrets, deps, incremental mutation, walking skeleton) with fail-closed `NOT_VERIFIED` and `--strict` mode | `tripwire.selftest.mjs` |

---

## 5. What an autonomous run can and cannot do

- **It can:** secure its own execution profile, quarantine web research and verify quotes, author a frozen spec, render a design spike, build with per-slice tripwires, test, run a deterministic scanner floor + multi-round red team, patch with mutation checks, verify staging deploys, and measure its own metrics.
- **It cannot:** replace real human user research, assistive-technology testing with real users, or a human penetration test. Label heuristics reviews as heuristics reviews, and use `NOT_VERIFIED` for anything outside the sandbox.
- **It cannot** reliably audit its own work in one context — always use fresh sessions and different model families where available.
- **Practical limit:** run **one phase per fresh session** and let `docs/progress.json` + `docs/gate-ledger.jsonl` carry verified state.

---

## 6. How to run

1. Verify the mechanical gate tools first:
   ```bash
   node pipeline/tools/run-selftests.mjs
   ```
2. Create `docs/00-intake/brief.md` with your product brief.
3. Run `pipeline/prompts/00-orchestrator.md` in an agent with sub-agent support, OR execute `00-guardrails.md` followed by `01` through `12` sequentially in fresh sessions.
4. Install the security skills named in `08-red-team.md` following each repo's README (`cloudflare/security-audit-skill`, `trailofbits/skills`). Every prompt includes a fallback procedure when a skill is absent.
5. Check traceability and ledger integrity at any point:
   ```bash
   node pipeline/tools/trace-check.mjs docs/02-spec/SPEC.md tests --allow-uncovered
   node pipeline/tools/gate-ledger.mjs verify docs/gate-ledger.jsonl
   ```

Default stack assumed by the prompts: Next.js App Router, Drizzle + Postgres, Vitest, fast-check, Playwright, axe-core, Stryker, Semgrep, gitleaks, osv-scanner, OWASP ZAP/Nuclei, Schemathesis. Swap commands if your repo differs.

---

## 7. v2 Amendments (traceability to review findings R-01–R-15)

Every v2 change addresses a specific finding from the independent review in `comprehensive-development-lifecycle-prompts/content/REVIEW-AND-V2.md`:

- **R-01 (High):** Hardened `trace-check.mjs` (standalone tag lines, comment stripping before assertion scanning, tautology rejection, skip/todo/xfail errors, zero-requirement explanation, 17-case self-test checking both exit codes and exact diagnostic messages).
- **R-02 (High):** Phase `00-guardrails.md`, frozen test baseline (`trace-check.mjs --baseline/--check-baseline`), `protected-paths-check.mjs`, hash-chained `gate-ledger.mjs`, logged verifier context manifests (`filesGivenToVerifier[]`).
- **R-03 (High):** Resolved stop-rule contradiction between `00` and `08`; explicit `RUN-N-FULL` vs `RUN-N-DIFF` rounds; Round 2 is FULL on a new partition/order; `chapman-stop.mjs` implements Chapman capture–recapture (`N̂ = ((nA+1)(nB+1))/(m+1) − 1`, stop only on FULL round with 0 new + remaining ≤ 1, or 3 FULL rounds).
- **R-04 (High):** Pipeline threat model & per-phase sandbox profile (`00-guardrails.md`); two-stage quarantined Phase `01` research (Reader without shell/file-write → JSON → Synthesiser); `--ignore-scripts` default with `dependency-vetting.md` Install-Script Allowlist; OSS repos read-only.
- **R-05 (Medium):** `quote-verify.mjs` stores HTTP snapshots with SHA-256 hashes, verifies normalized quotes as substrings, fails if `not-found` rate > 20%; G1 counts only verified quotes from ≥3 distinct domains.
- **R-06 (Medium):** Cross-model verification (`second-opinion` / different model family) for G3, `06` boundary slices, `07`, `08` verifiers, and `09` post-patch validation; explicit `NOT_VERIFIED: single-model-family` when unavailable.
- **R-07 (Medium):** Required deterministic floor in `07` and `08` (Semgrep/CodeQL, `osv-scanner`/`npm audit`, `gitleaks` on tree + git history, ZAP/Nuclei DAST baseline on sandboxed prod build, Schemathesis API fuzzing) producing `scanner-leads.json` (leads, never findings).
- **R-08 (Medium):** `entrypoint-enum.mjs` scans attack surface into `entrypoints.json` and enforces `entrypoints.json ⊆ coverage-ledger.json` by script before LLM coverage critics run.
- **R-09 (Medium):** Evidence tiers sidecar (`evidence-tiers.json` + `pipeline/schemas/evidence-tiers.schema.json`): **T1 Executed**, **T2 Bounded stress** (≥20 seeds + measured cost vs spec budget), **T3 Static proof** (explicit controls-checked list, 2 independent verifiers, Medium ceiling); `findings.json` schema preserved intact.
- **R-10 (Medium):** Removed unmeasured "6/10 → 9/10" rating; added Phase `12` planted-bug calibration on throwaway branch `calibration/<pipeline-version>` (`pipeline/VERSION`), threshold ≥ 0.70 overall and > 0 per applicable class.
- **R-11 (Medium):** Per-slice deterministic `tripwire.sh` + incremental Stryker mutation on changed files + fresh boundary-slice differential review in `06`; fixes in `09` must kill their own mutants.
- **R-12 (Low–Medium):** Phase `03` rendered design spike (signature element + empty + error states, 360/1280 px screenshots before G3), token lint, and `spec-freeze.mjs` content-hashed Spec Freeze after G2/G3/G4.
- **R-13 (Low–Medium):** Non-blocking Decision Digest (`DECISION-DIGEST.template.md` → `docs/02-spec/decision-digest.md`) after G2; unreviewed decisions surfaced in `FINAL-REPORT.md`.
- **R-14 (Low):** New Phase `11` (Deploy + Post-Deploy Verification: `/api/health` build ID, staging ×3 smoke, real-origin headers/CSP, rollback drill, migration safety, synthetic alert test) and Phase `12` (Pipeline Evaluation + Calibration).
- **R-15 (Low):** 11-term weasel-word lint (ignoring backticked identifiers), 3-digit requirement ID format validation, strict JSON Schemas in `pipeline/schemas/` (`progress.schema.json`, `budgets.schema.json`, `gate-ledger-entry.schema.json`, `extract.schema.json`, `evidence-tiers.schema.json`), and per-slice budget caps.

### Honest residual risks v2 does not remove
- **Same-model correlation** remains whenever only one model family is available (flagged via `NOT_VERIFIED: single-model-family`, and Chapman estimates remain optimistic).
- **Regex/heuristic limits in tools:** `trace-check.mjs` and `entrypoint-enum.mjs` are lightweight static scanners, not full TypeScript AST/type-graph analyzers — a determined actor can still write weak non-tautological assertions like `expect(x).toBeDefined()`, which is why per-slice incremental mutation testing (Stryker) is paired with `trace-check.mjs`.
- **Host sandbox enforcement:** OS-level write-deny mounts, network egress allowlists, and tool-stripped sub-agent contexts depend on the host agent platform; where the host cannot enforce them, `guardrails.md` logs `NOT_VERIFIED` and post-hoc git/ledger tools detect tampering instead of preventing it upfront.
- **Real human validation:** usability studies, assistive-technology testing with real users, and human penetration tests remain outside any automated pipeline.
- **Minimum viable subset for small projects:** if full Phases `00`–`12` are heavier than a small project warrants, the highest-leverage core is `trace-check.mjs` + `--check-baseline`, the `08`/`09` FULL-round + `chapman-stop.mjs` rule, and `00-guardrails.md` before any open-web research.
