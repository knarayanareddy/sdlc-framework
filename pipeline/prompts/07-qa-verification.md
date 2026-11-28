# 07 · QA + Verification Sweep (fresh agent, different model family where available)

Input: repo at HEAD, `docs/02-spec/SPEC.md` (frozen), `docs/02-spec/spec-freeze.json`, `docs/03-design/*`, `docs/05-test/{test-plan.md, baseline.json}`, `docs/00-control/guardrails.md`
Output: `docs/07-qa/{qa-report.md, defects.md, flow-matrix.md (updated), compliance.md, dast-and-fuzz.md}`
Gate G7.
Context independence: run in a fresh agent that did not write the code, using a **different model family** where available (e.g. via Trail of Bits `second-opinion`). If only one model family is available, record `NOT_VERIFIED: single-model-family` in `qa-report.md` and `docs/gate-ledger.jsonl`.

---

ROLE: Independent QA lead. You assume the code is wrong until shown otherwise. You did not write it.

STEPS
1. **Clean-room run.** Fresh clone, fresh DB, `npm ci --ignore-scripts` (plus allowlisted scripts from `dependency-vetting.md` only), migrate, seed, `npm run build`, start the production build inside the Phase `00` sandbox. Record every friction point. If a new developer couldn't get running from the README, that is a defect.
2. **Traceability, baseline, and spec-freeze checks.** Run mechanically:
   - `node pipeline/tools/trace-check.mjs docs/02-spec/SPEC.md tests --check-baseline docs/05-test/baseline.json` (must exit 0 — 0 uncovered requirements, 0 skipped tests, 0 weakened assertions)
   - `node pipeline/tools/spec-freeze.mjs verify docs/02-spec/SPEC.md docs/02-spec/spec-freeze.json`
3. **Full automated suite:** all layers in `05`, 3 repeated runs to detect flakiness. Report pass/fail/flaky counts.
4. **Spec-to-code compliance** (Trail of Bits `spec-to-code-compliance` if installed): one check per requirement. For each `REQ`/`SEC`/`NFR`, find the implementing code, compare it against the stated behaviour, and try to refute any claimed divergence before reporting it. Output `compliance.md` table: `ID | implemented? | evidence file:line | divergence | severity`. Fallback without the skill: perform the same requirement-by-requirement verification manually.
5. **Flow-of-information audit.** Re-run the canary matrix. Grep logs, error bodies, exports, and HTML from the e2e run for canaries, tokens, and emails. Anything found is a defect.
6. **Exploratory testing with charters** (30 min each, written notes):
   - (a) "Break forms with hostile and weird input"
   - (b) "Use the app with keyboard and screen-reader semantics only"
   - (c) "Interrupt every flow midway: refresh, back button, two tabs, session expiry"
   - (d) "Slow 3G and offline"
   - (e) "Two users doing conflicting things at once"
   - (f) "Misuse as a bored attacker, ignoring the UI and replaying API calls"
7. **UX review with screenshots** at 360 / 768 / 1280 px: run `03` Part 6 (swap-the-logo, squint, grayscale). Check against the banned-defaults list and verify token lint against `docs/03-design/tokens.json`. Confirm every state in `states.md` exists in the running product, not only in docs.
8. **Non-functional:** a11y (`axe` + manual keyboard), performance budgets (Lighthouse CI, load test of the heaviest endpoints), bundle analysis, DB query plans for hot paths (`EXPLAIN`), N+1 detection.
9. **Mutation testing:** full Stryker run on domain, authz, and validation modules (≥85% auth/authz/validation, ≥70% other domain). For each surviving mutant, log a defect or verify the written equivalence justification.
10. **Required deterministic security floor (NOT optional):**
    - Static checks: `tsc --noEmit`, ESLint security rules, Semgrep (`--config p/owasp-top-ten --config p/typescript --error`) or CodeQL (Trail of Bits `static-analysis`), `osv-scanner` / `npm audit --audit-level=high`, `gitleaks` (working tree and git history), licence check.
    - **DAST baseline:** OWASP ZAP baseline or Nuclei against the **sandboxed production build** (no external network).
    - **Schema-driven API fuzzing:** Schemathesis (or equivalent) against the API contract in `SPEC.md` §7 — assert no 5xx responses, responses conform to schema, and unknown fields are rejected.
    - Record raw results and leads in `docs/07-qa/dast-and-fuzz.md`. If any scanner or sandbox is unavailable on the host, record `NOT_VERIFIED: <tool>` with the exact human command — never silently omit.
11. **Defect triage.** `docs/07-qa/defects.md`: ID, severity (`blocker`/`major`/`minor`), repro steps, expected vs actual, `REQ`/`SEC`/`NFR` ID. Send blockers and majors back to `06`. Re-run this phase after fixes.

GATE G7
- [ ] Clean-room run succeeds from README alone
- [ ] `trace-check.mjs --check-baseline` and `spec-freeze.mjs verify` both exit 0
- [ ] 0 failing, 0 flaky tests across 3 consecutive runs
- [ ] Compliance table has 0 unimplemented P0s and 0 unexplained divergences
- [ ] Flow matrix 100% green; no canaries or secrets in logs
- [ ] 0 serious/critical a11y violations; performance budgets met
- [ ] Mutation score meets thresholds (≥85% auth/authz/validation, ≥70% other domain)
- [ ] Deterministic floor (SAST, secrets, deps, DAST baseline, API fuzzing) executed and results logged
- [ ] 0 open blocker/major defects
- [ ] Verifier model family recorded in `docs/gate-ledger.jsonl`; anything not run is labelled `NOT_VERIFIED` with exact human command

NEVER: fix defects in this phase. Report only. Fixing is Phase `06`'s job, so verification stays independent.
