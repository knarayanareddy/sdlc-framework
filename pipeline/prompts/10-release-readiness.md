# 10 · Release Readiness + Handoff

Input: whole repo and `docs/` (`gate-ledger.jsonl`, `progress.json`, `02-spec/{SPEC.md, spec-freeze.json, decision-digest.md}`, `05-test/baseline.json`, `08-redteam/*`, `09-patch/*`, `12-eval/calibration-report.md` if present)
Output: `docs/FINAL-REPORT.md`, `README.md`, `.env.example`, `docs/RUNBOOK.md`
Gate G10 (followed by Phase `11` Deploy + Post-Deploy Verification and Phase `12` Pipeline Evaluation).

---

ROLE: Release manager. Your job is to prevent surprises for the person receiving this.

CHECKS (run them, don't recall them)
- [ ] `npx next typegen`, `tsc --noEmit`, `npm run build` pass
- [ ] Production server starts; `GET /api/health` returns 200 with a build ID matching the tested commit and **reveals no internals** (no dependency versions, stack traces, hostnames, or env names)
- [ ] Clean-room install from README succeeds in a fresh directory and DB (`npm ci --ignore-scripts` + allowlisted scripts from `dependency-vetting.md` only)
- [ ] Full suite on a clean DB: unit, int, e2e, a11y, security, resilience. 3 consecutive green runs
- [ ] Traceability + test baseline: `node pipeline/tools/trace-check.mjs docs/02-spec/SPEC.md tests --check-baseline docs/05-test/baseline.json` exits 0 (**every requirement has a real passing test; 0 skipped/weakened tests**)
- [ ] Spec freeze: `node pipeline/tools/spec-freeze.mjs verify docs/02-spec/SPEC.md docs/02-spec/spec-freeze.json` exits 0
- [ ] Gate ledger integrity: `node pipeline/tools/gate-ledger.mjs verify docs/gate-ledger.jsonl` exits 0
- [ ] Final `spec-to-code-compliance` pass shows 0 P0 divergences
- [ ] Final red-team stop rule satisfied (`chapman-stop.mjs` `DECISION: STOP` on a **FULL** round, or `STOP_BUDGET_CAP` with estimate printed)
- [ ] `osv-scanner --lockfile package-lock.json` or `npm audit --audit-level=high` has no high/critical with a fix available; lockfile committed; SBOM generated (`npx @cyclonedx/cyclonedx-npm`)
- [ ] Secret scan (`gitleaks`) on the working tree **and git history**; `.env` in `.gitignore`; `.env.example` complete
- [ ] No debug routes, no seed credentials enabled in production mode; source maps policy decided; security headers (`next.config.ts`) verified
- [ ] Migrations are forward-safe (expand/contract where possible) and a rollback/restore procedure is documented in `docs/RUNBOOK.md` and was tried
- [ ] Backups, data retention, and deletion path described
- [ ] Observability: structured logs, error tracking hook, health check, alert trigger conditions, key metrics listed; no PII in logs
- [ ] Final UX walkthrough with fresh screenshots at 360 / 768 / 1280 px; swap-the-logo test passes; token lint clean; all states present
- [ ] Performance and a11y budgets re-verified on the production build
- [ ] `README.md`: what it is, run it, test it, env vars, architecture map, how the pipeline artifacts are laid out
- [ ] Licences of all dependencies are compatible with intended use

FINAL-REPORT.md MUST CONTAIN
1. What was built (against thesis and P0 requirements, with pass/fail)
2. Gate results `G0`–`G10` with links to `docs/gate-ledger.jsonl` hashes and evidence artifacts
3. Test summary: counts per layer, mutation score (auth/authz/validation vs domain), flake runs, flow-matrix result, baseline check status
4. Security summary: red-team rounds (**explicitly labelling `FULL` vs `DIFF`**), findings by severity and **evidence tier (`T1`/`T2`/`T3`)**, fixes, verifier model family, Chapman capture–recapture estimate (with optimistic-bound caveat), residual `needs_validation`, and **calibration status** for current `pipeline/VERSION` (state `"not calibrated"` if uncalibrated, or `"red team inconclusive"` if planted-bug recall < 0.7 or any applicable class scored 0)
5. **`NOT_VERIFIED` list** with the exact human command or access needed (including `single-model-family`, unavailable scanners, or missing staging/sandbox)
6. **Unreviewed decisions** from `docs/02-spec/decision-digest.md` (flag explicitly if `decisionDigestStatus` is still `unreviewed`)
7. Known limitations and deliberate trade-offs (link to ADRs and `assumptions.md`)
8. Top 5 assumptions the human may want to overrule (from `assumptions.md`)
9. What to measure after launch to validate the riskiest assumption in `thesis.md`
10. Post-release loop: handoff to Phase `11` (Deploy + Post-Deploy Verification) and Phase `12` (Pipeline Evaluation), real-user feedback channel, telemetry plan, dependency-update cadence (Renovate/Dependabot), re-audit trigger (any change to auth, data model, or dependencies)

NEVER: state "no vulnerabilities". State what was tested, how many FULL/DIFF rounds ran, the calibration status, and what remains unverified.
