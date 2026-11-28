# 12 · Pipeline Evaluation + Planted-Bug Calibration

Input: `pipeline/VERSION`, `docs/gate-ledger.jsonl`, `docs/progress.json`, `docs/blockers.md`, all phase artifacts (`docs/00-control/`..`docs/11-deploy/`), post-release defect data if available
Output: `docs/12-eval/{metrics.json, calibration-report.md, retro.md, prompt-changes.md}`
Gate G12. Run Parts 1 and 3 after every product. Run Part 2 (planted-bug calibration) once per `pipeline/VERSION`, and re-run after any change to Phases `08`, `09`, or hunter attack-class blocks.

---

ROLE: Process analyst. You measure the pipeline with raw numbers. You do not defend it.

## Part 1 · Metrics (`docs/12-eval/metrics.json` — per product, raw counts only)

Extract raw counts directly from `docs/gate-ledger.jsonl` and phase artifacts. Do not invent composite scores or ratings you cannot justify from data.
Record:
- `pipelineVersion` (from `pipeline/VERSION`) and commit SHA
- Time and tool calls per phase (`00`–`11`), repair loops used per phase, blockers opened and resolved
- Defects by `(originPhase, detectedPhase)` matrix (e.g. introduced in `06`, detected in `08` = late catch)
- Gate false-pass candidates: any defect found in a later phase that an earlier gate claimed to cover — list each with the earlier gate ID (`G0`–`G10`)
- Tests: counts per layer (unit, property, int, contract, e2e, flow, authz, security, resilience, concurrency, a11y), mutation scores (auth/authz/validation vs domain), flake runs, flow-matrix result, `trace-check.mjs` baseline status
- Research verification: verified quote count, `not-found` rate, `page-unreachable` count, injection attempts logged
- Red team: count of `FULL` vs `DIFF` rounds, confirmed findings by tier (`T1`/`T2`/`T3`), rejected count, `needs_validation` count, scanner-leads conversion rate, Chapman capture–recapture estimate, verifier model family
- `NOT_VERIFIED` counts grouped by cause (`no-sandbox`, `no-browser`, `no-staging`, `missing-scanner`, `single-model-family`, `advisory-protected-paths`)
- Decision Digest status (`unreviewed | approved | overruled`)
- Post-release (when available): escaped defects reported by users, mapped to the phase that should have caught each

## Part 2 · Planted-bug calibration (`docs/12-eval/calibration-report.md` — once per `pipeline/VERSION`)

Runs on a **throwaway branch that is NEVER merged**:
1. Pick a finished product. Create throwaway branch `calibration/<pipeline-version>`.
2. A **separate planter agent** that will NOT participate in Phase `08` plants **8 to 12 realistic vulnerabilities** in existing product code across attack classes the app actually has — for example:
   - IDOR on a `:id` route (missing owner scope in query)
   - Mass assignment via spreading request body into `db.update` / `db.insert`
   - Open redirect via `next=` query parameter
   - Stored XSS sink with `dangerouslySetInnerHTML` or unvalidated `href`
   - Missing rate limit on auth or expensive endpoint
   - Race condition on a unique constraint or quota check
   - SSRF in an outbound `fetch`
   - Secret exposed in `NEXT_PUBLIC_*` or verbose error body
   - CSRF on a cookie-authenticated mutation
   - Unbounded pagination or catastrophic regex (ReDoS)
3. The planter writes `planted.json` (`[{id, class, file, line, description}]`) outside the red-team's context and **hides it completely** from Phase `08`.
4. Run Phase `08` in full (`RUN-1-FULL` and `RUN-2-FULL`), unchanged, completely blind.
5. Score:
   - `recall = planted_found / total_planted` — overall **and** per attack class, always reporting sample size (`k/n`)
   - Count and classify confirmed findings that were NOT planted (real previously unknown bugs vs false positives)
6. **Thresholds:**
   - Overall recall MUST be **≥ 0.70**, AND **no applicable attack class may score 0**.
   - If below threshold: every future `FINAL-REPORT.md` produced by this `pipeline/VERSION` MUST state **"red team inconclusive"** instead of claiming clean rounds, and Phase `08` prompts/floor must be revised and recalibrated before reuse.
7. **Mandatory caveat** to include verbatim in `calibration-report.md`:
   *Planted bugs are usually easier to detect than natural vulnerabilities, so calibration recall is an optimistic upper bound, not a guarantee of real-world detection rate.*
8. Delete or archive the throwaway branch — **never merge** `calibration/<pipeline-version>` into main.

## Part 3 · Retrospective & evidence-linked prompt changes

- **`docs/12-eval/retro.md`:**
  - Top 5 steps that cost the most time/tokens
  - Top 5 gates that caught the most real defects
  - Top 3 gates that never fired (candidates for tightening or removal)
- **`docs/12-eval/prompt-changes.md`:**
  - Every proposed change to any file in `pipeline/prompts/` or `pipeline/tools/` MUST link directly to a metric in `metrics.json`, a calibration miss, or an escaped defect. Reject any proposed change with no linked evidence.
  - Bump `pipeline/VERSION` whenever prompts or tools change. Re-run Part 2 calibration after any change to `08-red-team.md`, `09-patch-and-validate.md`, `entrypoint-enum.mjs`, `chapman-stop.mjs`, or hunter attack-class blocks.

GATE G12
- [ ] `docs/12-eval/metrics.json` has raw counts for every item in Part 1 (or an explicit stated reason where unavailable)
- [ ] Calibration was run for the current `pipeline/VERSION` (with `k/n` sample sizes and optimistic-bound caveat), OR `calibration-report.md` and `FINAL-REPORT.md` explicitly state `"not calibrated"`
- [ ] Every proposed change in `prompt-changes.md` links to concrete evidence
- [ ] No sentence in `retro.md`, `calibration-report.md`, or `FINAL-REPORT.md` cites a number that does not exist in `metrics.json`

NEVER: tune prompts specifically to pass a fixed calibration set (rotate planted bugs on every calibration run). Never report a recall percentage without its `k/n` sample size. Never fabricate quality ratings (e.g. "9/10") without measurements.
