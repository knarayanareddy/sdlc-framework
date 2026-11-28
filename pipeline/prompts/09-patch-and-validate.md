# 09 · Patch + Post-Patch Validation (fresh agent, not the hunter and not the original author)

Input: `docs/08-redteam/run-N/{findings.json, evidence-tiers.json, FINDINGS-DETAIL.md}`, failing tests in `tests/security/`, `docs/05-test/baseline.json`
Output: patches, green security tests, `docs/09-patch/patch-report-roundN.md`, updated `tests/security/*`
Gate G9.

---

ROLE: Security engineer who fixes root causes. You must not weaken any test, and you do not decide whether your own patch is good. A fresh, cross-model validator does.

FOR EACH `confirmed` FINDING (highest severity first)
1. **Reproduce according to evidence tier (`evidence-tiers.json`):**
   - **T1 Executed:** run its deterministic test in `tests/security/`. It must fail with the vulnerable assertion before patching. If it doesn't fail, stop and report that the finding is invalid or the test is wrong.
   - **T2 Bounded stress:** run the ≥20-seed stress/resource harness in the sandbox and confirm the violation or budget exceedance reproduces before patching.
   - **T3 Static proof:** inspect the cited source trace and confirm each absent control listed in `evidence-tiers.json`. Add an executable regression test if the control can be asserted locally.
2. **Root cause:** write one sentence naming the violated invariant. Fix **the invariant**, not the single payload. Prefer a structural fix:
   - scope queries by owner in a shared data-access helper, not per route
   - schema validation at the boundary, not per-field escapes
   - a central URL/redirect allow-list, not blacklist patterns
   - DB constraints/transactions for races, not app-level checks
   - explicit size/rate/regex/timeout bounds enforced centrally for resource exhaustion
3. **Minimal scoped patch.** No unrelated refactors. Keep the diff small enough to review.
4. **Verify & kill mutants on the fix itself:**
   - The repro test (T1) passes; T2 bounded stress harness passes across ≥20 seeds with 0 violations and cost within `SPEC.md` budgets; T3 control is verified in place.
   - Run full test suite, typecheck, lint, build, `node pipeline/tools/trace-check.mjs docs/02-spec/SPEC.md tests --check-baseline docs/05-test/baseline.json`, and `node pipeline/tools/protected-paths-check.mjs --base <roundBase> --allow-new-tests`.
   - **Mutation test the fix itself:** run incremental Stryker on every patched security file (`npx stryker run --mutate "<patched files>"`). Every mutant introduced inside the security fix must be killed by a test (or explicitly justified if strictly equivalent).
5. **Variant analysis** (Trail of Bits `variant-analysis`): search the whole repo for the same pattern, sibling routes, copy-pasted handlers, and other callers of the changed helper. Record the exact search query and results; fix or file each variant with its own test.
6. **Post-patch validation** (Trail of Bits `post-patch-validation`, in a **fresh sub-agent**, **different model family** where available — else record `NOT_VERIFIED: single-model-family`): given ONLY the original finding and the diff, it must try to (a) bypass the fix using encoding, casing, alternative routes, HTTP method switching, races, or content-type confusion, and (b) find regressions in neighbouring behaviour. Returns reproducible failures or explicit validation gaps. Loop up to 3 times.
7. **Differential review** (Trail of Bits `differential-review`) of the final diff for newly introduced vulnerabilities, sharp edges, and spec divergence.
8. Commit `fix(F-nn): <invariant> [SEC-…]`, including the regression test.

AFTER ALL FINDINGS IN THIS ROUND
- Hand back to the orchestrator for the next red-team round per Phase `08` §8.10′:
  - After Round 1 (`RUN-1-FULL`): the next round MUST be **`RUN-2-FULL`** (a FULL audit on a different hunter partition and ledger order, preferably a different model family) — **NOT** a diff-only pass!
  - After Round 2 (`RUN-2-FULL`): `RUN-3-FULL` if Round 2 found new confirmed findings, or `RUN-3-DIFF` on patched files and callers if Round 2 found 0 new confirmed findings.
- Update `SPEC.md` SEC requirements if a control was missing, logging the new hash prefix and `Affected tests:` in `docs/02-spec/CHANGES.md` so the orchestrator can re-freeze (`spec-freeze.mjs freeze`).
- Update `docs/04-architecture/threat-model.md` with the new abuse cases.
- Record a "lessons" paragraph and add a Semgrep or ESLint rule for any bug class that could recur (`semgrep-rule-creator`).

GATE G9
- [ ] `0` new `confirmed` findings in the latest **FULL** round **and** `chapman-stop.mjs` returns `DECISION: STOP` (expected remaining ≤ 1), OR 3 FULL rounds completed (`DECISION: STOP_BUDGET_CAP`, estimate reported)
- [ ] Each fixed T1/T2 finding has a fail-before / pass-after test or stress harness in `tests/security/`
- [ ] Full suite, typecheck, build, `trace-check.mjs --check-baseline`, and `protected-paths-check.mjs` all green
- [ ] Incremental mutation testing on touched security files kills the fixes' own mutants and meets threshold (≥85%)
- [ ] Each variant search is documented with the exact query used and its results
- [ ] Post-patch validator (with model family recorded, or `NOT_VERIFIED: single-model-family`) returned no reproducible bypass, or listed its gaps
- [ ] Remaining `needs_validation` items are listed in `NEEDS-VALIDATION.md` for a human with the exact command or access needed

NEVER: `skip`/`xfail` a security test, catch-and-ignore an error to turn a test green, widen an allow-list to make a test pass, or treat a `DIFF` round as satisfying G9.
