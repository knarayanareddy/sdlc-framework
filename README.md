# SDLC Framework (v2)

> **Autonomous Build Pipeline**: Guardrails → Quarantined Research → Frozen Spec → Design Spike / Threat Model → Baseline Tests → Tripwire Build Slices → QA → Red Team v2 → Patch → Release → Deploy Verify → Pipeline Eval.

A prompt, schema, and mechanical verification framework designed for LLMs, autonomous coding agents, and engineers. It combines phased execution prompts (`00`–`12`), zero-dependency self-tested gate tools, JSON Schemas, specification/decision templates, and a hardened Next.js + PostgreSQL starter scaffold.

---

## Architecture & Pipeline Flow (v2)

```
 BRIEF
   │
   ▼
[00 Guardrails + Control Plane] ──► pipeline threat model, sandbox profile, budgets.json,
   │  GATE G0                       protected-paths.txt, hash-chained gate-ledger.jsonl
   ▼
[01 Intake + Research (quarantined)] ──► Reader (web only, no shell/write, JSON only)
   │                                     → quote-verify.mjs (snapshots + substring match)
   │  GATE G1: ≥5 incumbents & ≥10 VERIFIED quotes (≥3 domains), not-found rate ≤20%
   ▼
[02 Spec] ──► SPEC.md (REQ/SEC/NFR-nnn, EARS, GWT, info-flow, numeric budgets, slices)
   │  GATE G2: trace-check (11 weasel words, ID format); fresh testability review
   ├──► [H1 Decision Digest] (non-blocking 1-page summary for human override)
   ▼
[03 Design + UX + Spike]    [04 Architecture + Threat Model]   (parallel, both read SPEC)
   │  G3: rendered spike       │  G4: abuse cases, authz matrix,
   │  360/1280, cross-model    │      numeric limits, install-script allowlist
   └──────────────┬────────────┘
                  ▼
           [FZ Spec Freeze] ──► spec-freeze.mjs (SHA-256 baseline; edits need CHANGES.md)
                  ▼
[05 Test Strategy + Scaffolding] ──► failing tests + frozen test baseline + walking skeleton
   │  GATE G5: trace-check --baseline (0 uncovered, 0 skips, 0 tautologies); skeleton green
   ▼
[06 Build in Vertical Slices] ◄────────────────────┐
   │  per slice: red → green → refactor →          │ max 3 repair loops + per-slice budgets
   │  tripwire.sh (types/lint/build/SAST/secrets/  │
   │  osv/baseline/spec-freeze/protected-paths/    │
   │  incremental Stryker) + fresh diff review on  │
   │  boundary slices → commit                     │
   ▼                                               │
[07 QA / Verification Sweep] (fresh, cross-model) ─┘ blockers/majors return to 06
   │  GATE G7: clean-room, 3× flake, compliance, canary matrix, DAST baseline, API fuzz, mutation
   ▼
[08 Red Team v2] Deterministic floor → entrypoint-enum → Cloudflare 6 phases + ToB lenses
   │             → cross-model verify → Evidence Tiers (T1/T2/T3) → report
   ▼
[09 Patch + Post-Patch Validation] (fresh, cross-model) → fixes kill their own mutants
   │  Rounds: FULL → patch → FULL (new partition) → FULL/DIFF; chapman-stop.mjs
   │  GATE G9: FULL round 0 new + remaining ≤ 1 (or 3 FULL rounds)
   ▼
[10 Release Readiness + Handoff] ──► build, /api/health, ledger verify, SBOM, FINAL-REPORT.md
   │  GATE G10
   ▼
[11 Deploy + Post-Deploy Verification] ──► buildId match, staging ×3 smoke, live headers/CSP,
   │  GATE G11                             rollback drill, migration safety, synthetic alert test
   ▼
[12 Pipeline Evaluation + Calibration] ──► raw metrics.json, planted-bug calibration (per VERSION),
      GATE G12                             retro.md, evidence-linked prompt-changes.md
```

---

## Repository Structure

- **`pipeline/`** (`VERSION`: `2.0.0`)
  - **`prompts/`**: Phased execution prompts:
    - `00-orchestrator.md`: Master controller prompt with gate-ledger logging, cross-model dispatch, spec freeze, and capture–recapture stop rule.
    - `00-guardrails.md`: Pipeline threat model, per-phase sandbox profile, protected paths, budgets, install policy, and prompt-injection rules (Gate G0).
    - `01-intake-and-research.md`: Two-stage quarantined research (shell-less JSON Reader → `quote-verify.mjs` → Synthesiser) (Gate G1).
    - `02-spec-authoring.md`: Strict requirement drafting with Given/When/Then, numeric budgets, and non-blocking Decision Digest (Gate G2 + H1).
    - `03-design-ux.md`: Point-of-view UX, rendered design spike (360/1280 px), token lint, and cross-model no-AI-tells review (Gate G3).
    - `04-architecture-threat-model.md`: Trust boundaries, ADRs, STRIDE threat model, authz matrix, and install-script allowlist (Gate G4).
    - `05-test-strategy-and-scaffold.md`: Red test suite, walking skeleton, and frozen test baseline (`docs/05-test/baseline.json`) (Gate G5).
    - `06-build-slices.md`: Vertical slices with per-slice `tripwire.sh`, incremental Stryker mutation, and fresh boundary-slice differential review.
    - `07-qa-verification.md`: Independent cross-model QA sweep, DAST baseline, API fuzzing, and mutation testing (Gate G7).
    - `08-red-team.md`: Deterministic floor, scripted entry-point coverage gate, Cloudflare 6 phases + Trail of Bits lenses, T1/T2/T3 evidence tiers, and Chapman stop rule.
    - `09-patch-and-validate.md`: Root-cause patches that kill their own mutants + cross-model post-patch validation (Gate G9).
    - `10-release-readiness.md`: Pre-flight verification, gate-ledger & spec-freeze checks, SBOM, and honest `FINAL-REPORT.md` (Gate G10).
    - `11-deploy-and-verify.md`: Artifact identity, staging ×3 smoke, real-origin headers/CSP, rollback drill, and synthetic alert test (Gate G11).
    - `12-pipeline-eval.md`: Raw pipeline metrics, throwaway-branch planted-bug calibration, retrospective, and evidence-linked prompt changes (Gate G12).
  - **`tools/`**: Zero-dependency mechanical gate tools (each with a `.selftest.mjs` suite):
    - `trace-check.mjs`: Hardened spec lint + requirement-to-test traceability + `--baseline` / `--check-baseline`.
    - `gate-ledger.mjs`: Append-only SHA-256 hash-chained `docs/gate-ledger.jsonl` (`init`, `run`, `record`, `verify`).
    - `quote-verify.mjs`: Stage A schema validator, Stage B HTTP snapshotter, Stage C normalized substring quote verifier.
    - `spec-freeze.mjs`: SHA-256 spec freeze and drift detector requiring `CHANGES.md` with `Affected tests:`.
    - `entrypoint-enum.mjs`: Deterministic Next.js/TS attack-surface enumerator and `coverage-ledger.json` subset gate.
    - `chapman-stop.mjs`: Capture–recapture stop-rule calculator enforcing FULL rounds and optimistic-bound caveats.
    - `protected-paths-check.mjs`: Git-diff detector preventing build agents from tampering with existing tests, tools, or ledger files.
    - `tripwire.sh`: Per-slice deterministic check runner with fail-closed `NOT_VERIFIED` reporting and `--strict` mode.
    - `run-selftests.mjs`: Runs all tool self-test suites.
  - **`schemas/`**: JSON Schemas for `progress.json`, `budgets.json`, `gate-ledger.jsonl` entries, research extracts, and red-team `evidence-tiers.json`.
  - **`templates/`**: `SPEC.template.md` and `DECISION-DIGEST.template.md`.
  - **`README.md`**: Full v2 operating manual, enforcement ladder, and review traceability (`R-01`–`R-15`).
- **`src/`**: Hardened Next.js 16 App Router starter with Drizzle ORM, PostgreSQL, baseline security headers (`next.config.ts`), and build-ID `/api/health` endpoint.
- **`comprehensive-development-lifecycle-prompts/`**: Independent review dossier and interactive v1→v2 atlas that motivated the v2 implementation.

---

## Usage

### 1. Verify All Mechanical Gate Tools
Run all tool self-tests (requires Node.js ≥20, no npm install needed):
```bash
npm run test:pipeline
# or directly:
node pipeline/tools/run-selftests.mjs
```

### 2. Common Gate Commands
```bash
# Spec lint + requirement traceability (+ baseline freeze/check)
node pipeline/tools/trace-check.mjs docs/02-spec/SPEC.md tests --allow-uncovered
node pipeline/tools/trace-check.mjs docs/02-spec/SPEC.md tests --check-baseline docs/05-test/baseline.json

# Hash-chained gate ledger
node pipeline/tools/gate-ledger.mjs init docs/gate-ledger.jsonl --model orchestrator
node pipeline/tools/gate-ledger.mjs verify docs/gate-ledger.jsonl

# Research quote verification
node pipeline/tools/quote-verify.mjs docs/01-research/extracts docs/01-research/snapshots --fetch

# Spec freeze & drift verification
node pipeline/tools/spec-freeze.mjs freeze docs/02-spec/SPEC.md docs/02-spec/spec-freeze.json
node pipeline/tools/spec-freeze.mjs verify docs/02-spec/SPEC.md docs/02-spec/spec-freeze.json

# Red-team entry-point enumeration & ledger coverage check
node pipeline/tools/entrypoint-enum.mjs scan src --out docs/08-redteam/run-1/entrypoints.json
node pipeline/tools/entrypoint-enum.mjs check-ledger docs/08-redteam/run-1/entrypoints.json docs/08-redteam/run-1/coverage-ledger.json

# Red-team capture-recapture stop decision
node pipeline/tools/chapman-stop.mjs --nA 6 --nB 5 --m 4 --round-type FULL --new-findings 0 --full-rounds 2

# Per-slice tripwire
pipeline/tools/tripwire.sh --base HEAD~1 --log docs/06-build/slice-01-tripwire.log
```

### 3. Autonomous Agent Execution
1. Place project brief in `docs/00-intake/brief.md`.
2. Feed `pipeline/prompts/00-orchestrator.md` into an autonomous agent capable of sub-agents (e.g., Claude Code, Codex, or Antigravity).
3. If running manually, execute `00-guardrails.md`, then `01` through `12` sequentially in fresh context windows, running the mechanical gate tools directly between phases.

---

## License
MIT
