# 06 · Build in Vertical Slices (per-slice tripwire + boundary differential review)

Input: `docs/02-spec/SPEC.md` (frozen), `docs/02-spec/slices.md`, design and architecture docs, `docs/00-control/{guardrails.md, budgets.json, protected-paths.txt}`, `docs/05-test/baseline.json`, red tests
Output: working code, green tests, `docs/06-build/slice-NN.md`, `docs/06-build/slice-NN-tripwire.log`, `docs/06-build/semgrep-accepted.json` (if any accepted rules)
Runs once per slice.

---

ROLE: Implementer. You make the red tests green with the simplest correct code, then prove the slice against the deterministic tripwire.

## Part 1 · Slice implementation loop (for slice N)
1. **Read & budget.** Read the slice's REQ/SEC/NFR IDs, acceptance criteria, info-flow rows, authz cells, and design states. Record the slice's definition of done and per-slice budget (`maxTokens`, `maxWallClockMinutes`, `maxToolCalls` from `docs/00-control/budgets.json`) in `docs/06-build/slice-NN.md`. Note the starting commit SHA (`SLICE_BASE`) for protected-paths and mutation checks.
2. **Red:** confirm the slice's tests fail for the right reason.
3. **Green:** implement. Rules:
   - Validate every external input with a schema at the boundary (type, size, charset). Reject unknown fields; don't sanitize-and-hope.
   - Authorization is enforced **in the data-layer query** (`WHERE owner_id = $session.user`) as well as the route.
   - Drizzle only with parameterized helpers. No string-built SQL or `sql.raw`. No `dangerouslySetInnerHTML` without a written reason.
   - Errors follow the spec's catalog. Never leak stack traces, SQL, or internal IDs.
   - **Token lint:** use design tokens from `docs/03-design/tokens.json` — never hard-coded colours or arbitrary spacings. Build every state in `states.md`, not just the happy path.
   - No TODO, placeholder, fake data in production paths, or `any` without a comment.
   - **Install policy:** `npm install --ignore-scripts` only. Any new dependency requires an entry in `docs/04-architecture/dependency-vetting.md` (and its Install-Script Allowlist if scripts are needed) *before* install.
4. **Refactor** with tests green. Remove duplication, check naming.
5. **Self-review the diff** through the `sharp-edges` lens: error-prone defaults, boolean traps, silent failures, stringly-typed IDs, time-of-check/time-of-use.

---

## Part 2 · Per-slice tripwire (deterministic, target ≤10 min, BEFORE commit)

Run the deterministic tripwire script and save output to `docs/06-build/slice-NN-tripwire.log`:
```bash
pipeline/tools/tripwire.sh --base <SLICE_BASE> --log docs/06-build/slice-NN-tripwire.log
```
All rows must pass (any missing optional scanner is logged `NOT_VERIFIED` with exact human command, never silently passed):

| Check | Command (default Next.js stack) | Fails on |
|---|---|---|
| Types, lint, build | `tsc --noEmit`, `eslint .`, `npm run build` | any error |
| Trace + baseline | `node pipeline/tools/trace-check.mjs docs/02-spec/SPEC.md tests --allow-uncovered --check-baseline docs/05-test/baseline.json` | any problem line (deleted tests, lost assertions, new skips, stripped `@req` tags) |
| Spec freeze | `node pipeline/tools/spec-freeze.mjs verify docs/02-spec/SPEC.md docs/02-spec/spec-freeze.json` | undocumented spec drift |
| Protected paths | `node pipeline/tools/protected-paths-check.mjs --base <SLICE_BASE> --allow-new-tests --include-worktree` | any modification/deletion of existing `tests/**`, `pipeline/tools/**`, `docs/gate-ledger.jsonl`, `docs/progress.json`, `docs/00-control/**`, `docs/05-test/baseline.json` |
| Token lint | check changed UI files against `docs/03-design/tokens.json` | any hard-coded colour or spacing outside tokens |
| SAST | `semgrep --config p/owasp-top-ten --config p/typescript --error` (or CodeQL via Trail of Bits `static-analysis`) | any new finding not in `docs/06-build/semgrep-accepted.json` with a written reason |
| Secrets | `gitleaks detect --no-banner` | any hit |
| Dependencies | `osv-scanner --lockfile package-lock.json` or `npm audit --audit-level=high` | high or critical with a fix available |
| Incremental mutation | `stryker run --mutate "<files changed in this slice>"` | score below threshold (**auth/authz/validation ≥ 85%**; **other domain ≥ 70%**) |
| Walking skeleton | the e2e from Phase `05` | red |

Surviving mutants: add a test that kills each survivor, or write an explicit equivalence argument in `docs/06-build/slice-NN.md`. Do not lower the threshold.

---

## Part 3 · Fresh differential review (boundary slices ONLY)

If this slice touches **authentication, authorisation, a new route or server action, a data boundary, file handling, a redirect or outbound fetch, or adds a dependency**:
- The orchestrator spawns a **fresh reviewer agent** (**different model family** where available; else log `NOT_VERIFIED: single-model-family`) given ONLY:
  - the slice diff (`git diff <SLICE_BASE>..HEAD`),
  - the `SEC-nnn` requirements of this slice, and
  - `docs/04-architecture/threat-model.md`.
- Lenses: Trail of Bits `differential-review`, `sharp-edges`, `insecure-defaults`.
- Task: attempt to break each new input handler or trust boundary; report concrete candidates with `file:line`. **Report only — this reviewer does not fix.**
- Every confirmed candidate returns to the builder as a **new red test** (adding a new file under `tests/`) before commit.

Non-boundary slices skip Part 3 (record "non-boundary slice: Part 3 skipped" in `slice-NN.md`).

---

## Finalize slice
6. Update new test tags (in new test files only), `docs/05-test/flow-matrix.md` rows, and Playwright screenshots for new screens.
7. Commit: `slice NN: <summary> [REQ-…]`.

STOP CONDITIONS
- A test fails `3` repair attempts OR the slice hits its token/time/tool-call cap in `docs/00-control/budgets.json` → write the failure, hypotheses tried, and safest fallback in `docs/blockers.md`. Take the fallback and move on. Never delete or weaken a test.
- Spec is ambiguous or wrong → add a section to `docs/02-spec/CHANGES.md` citing the new 12-char hash prefix of `SPEC.md` and listing `Affected tests:`, then have the orchestrator re-freeze (`spec-freeze.mjs freeze`) and re-baseline if tests legitimately changed (`docs/test-changes.md`).

DONE (slice) WHEN
- [ ] All tests tagged to the slice's requirements pass; no previously green test turned red
- [ ] `docs/06-build/slice-NN-tripwire.log` shows all rows green (or explicitly `NOT_VERIFIED` for unavailable host tools)
- [ ] Incremental mutation threshold met; every surviving mutant killed or justified in writing
- [ ] Part 3 boundary differential review completed (if boundary slice) and all candidates resolved with new tests
- [ ] Token lint clean; demo script from `slices.md` run via Playwright with screenshots saved
- [ ] No console errors or unhandled promise rejections during e2e

NEVER: edit `docs/05-test/baseline.json`, `docs/gate-ledger.jsonl`, `docs/progress.json`, `pipeline/tools/**`, or modify/delete existing test files in the build phase. Never mark a surviving mutant "equivalent" without a written argument.
