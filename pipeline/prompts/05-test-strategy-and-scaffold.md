# 05 · Test Strategy + Scaffolding + Frozen Test Baseline (tests before features)

Input: `docs/02-spec/SPEC.md` (frozen), `docs/03-design/*`, `docs/04-architecture/*`, `docs/00-control/{guardrails.md, protected-paths.txt}`, `pipeline/tools/trace-check.mjs`
Output: `docs/05-test/test-plan.md`, `docs/05-test/red-baseline.log`, `docs/05-test/baseline.json`, `docs/05-test/flow-matrix.md`, test harness, failing tests tagged to requirements, CI config
Gate G5.
Mechanical tools: `pipeline/tools/trace-check.mjs`, `pipeline/tools/trace-check.selftest.mjs`, `pipeline/tools/tripwire.sh` (all **BUILT and self-tested**).

---

ROLE: Test architect. Your goal is a suite that fails when the product is wrong and cannot be gamed by comments, skips, or weakened assertions.

TASK
1. **Verify the traceability tool first.** Run `node pipeline/tools/trace-check.selftest.mjs` once before trusting it. All self-test behaviours must pass.
2. **Install and configure safely** (via the package tool with `--ignore-scripts`, never by hand-editing `package.json`; add any package requiring install scripts — e.g. Playwright browsers — to `docs/04-architecture/dependency-vetting.md`'s Install-Script Allowlist first):
   Vitest, `@testing-library/react`, `fast-check`, Playwright, `@axe-core/playwright`, Stryker (mutation testing), `msw` if third parties exist. Add npm scripts: `test`, `test:int`, `test:e2e`, `test:sec`, `test:a11y`, `test:mutation`, `test:all`.
3. **Test DB isolation:** real Postgres, not mocks, for integration tests. Use a separate database or schema per worker and truncate or roll back between tests. Seed with builders (factories), not shared fixtures. Keep test runs isolated from external network and production secrets (`docs/00-control/guardrails.md`).
4. **Tag every test on its own standalone comment line:**
   ```ts
   // @req REQ-012
   // @req SEC-004
   ```
   `pipeline/tools/trace-check.mjs` enforces:
   - Tags MUST be on their own comment line (not trailing code).
   - Tagged files MUST contain ≥1 real, uncommented, non-tautological assertion (`expect(...)`, `assert(...)`, `fc.assert(...)`, etc.).
   - Any `it.skip`, `test.skip`, `todo`, `fixme`, `xit`, or `xfail` in a tagged file is a hard ERROR.
   - Property-based tests (`fast-check`) count as assertions via `fc.assert(`. Review every property to confirm it uses shrinkable inputs (a property over a constant or non-shrinkable generator is a smell).
5. **Write the tests first from the Given/When/Then.** They must **fail for the right reason** (feature absent), not for setup errors. Record the red run in `docs/05-test/red-baseline.log`.
6. **Freeze the test baseline (R-02):**
   ```bash
   node pipeline/tools/trace-check.mjs docs/02-spec/SPEC.md tests --allow-uncovered --baseline docs/05-test/baseline.json
   ```
   From this point onward, every slice in `06` and every gate in `06`–`10` runs:
   ```bash
   node pipeline/tools/trace-check.mjs docs/02-spec/SPEC.md tests [--allow-uncovered] --check-baseline docs/05-test/baseline.json
   ```
   Deleted test files, reduced assertion counts, newly added skips, or stripped `@req` tags FAIL the gate. Adding new test files is always allowed.
   - **Legitimate test change protocol:** if an existing test is genuinely wrong, fix it in its own dedicated commit with a written justification in `docs/test-changes.md`, and **only the orchestrator** (never the builder) re-runs `--baseline` to update `docs/05-test/baseline.json`.
7. **Wire the per-slice tripwire (`pipeline/tools/tripwire.sh`):** confirm Stryker incremental mutation (`--mutate "<changed files>"`) and `tripwire.sh` can run cleanly on slice 0 before starting Phase `06`.

LAYERS (each has an exit criterion)
| Layer | What | Exit criterion |
|---|---|---|
| Unit | Pure logic, validators, formatters, state machines | Every branch of domain logic |
| Property-based | Invariants (`fc.assert`): parse∘serialize identity, idempotency, monotonic totals, authorization never widens | ≥1 shrinkable property per domain invariant |
| Integration | Route handlers and server actions against real DB, including constraints, transactions, rollbacks | Every API contract row, every status code |
| Contract | Responses validated against `SPEC.md` §7 schemas; unknown fields rejected | 100% of endpoints |
| E2E (Playwright) | One test per user job in `jtbd.md` from **empty DB + seed** to done. Trace on failure | Every P0 flow green on a clean DB |
| **Information-flow** | See below | Matrix 100% |
| **Authz matrix** | Generated from `authz-matrix.md`: for each role × resource × action, assert allow/deny, plus cross-tenant attempts | Every cell executed |
| Security regression | `tests/security/`: one file per finding, written to fail on vulnerable code | Created in `08/09` |
| Resilience | DB down, slow query, third-party 500/timeout, duplicate submit, retry storms, partial failure mid-transaction | Each yields spec'd error state, no data corruption |
| Concurrency | Double-spend, lost update, parallel creates against unique constraints | Invariants hold under `Promise.all` ×50 |
| Migration | Fresh migrate, migrate with data, schema drift check | Green |
| Accessibility | axe on every screen and state, plus keyboard-only walkthrough | 0 serious/critical violations |
| Visual | Screenshot baselines at 360 / 768 / 1280 px | Reviewed, not blindly updated |
| Performance | Budgets from NFRs: API p95 under load (autocannon/k6), LCP/CLS/INP via Lighthouse CI, bundle size | Budgets met |
| Mutation | Stryker on domain and security modules (incremental per slice in `06`, full in `07`) | Score ≥ 85% on auth/authz/validation, ≥ 70% on other domain |

**FLOW-OF-INFORMATION TESTS (the "does everything connect" check)**
For each row of the spec's information-flow table:
1. Submit a **unique canary** (e.g. `CANARY_<row>_<uuid>` plus variants containing `<script>`, `' OR 1=1--`, `${7*7}`, unicode, 1 MB string) via the real entry point.
2. Assert it **arrives** where the spec says (DB row, API response, rendered page, email/outbox).
3. Assert it **is transformed** as specified (trimmed, encoded, truncated, rejected with correct error).
4. Assert it **does not appear** where forbidden: other users' views, logs, error bodies, URLs, analytics, caches, exports, HTML as executable markup.
5. Assert deletion and retention behaviour.
Record results in `docs/05-test/flow-matrix.md` (row × sink × pass/fail).

**WALKING SKELETON (find blockers on day one)**
Create a single e2e that boots the production build, runs migrations and seed, signs in, creates one record, reads it back, signs out, and checks `/api/health` (returning build ID and no internals). It must be green before slice 1 starts and stays green in every later commit.

**QUALITY RULES FOR TESTS**
- No `sleep`; wait on conditions. Fixed clock and seeded randomness. A test failing twice in 20 runs is quarantined and fixed within the slice.
- One behaviour per test; names read like requirements.
- Never assert on implementation details (private functions, class names).
- Mocks only for third-party network. Never mock the DB or your own modules in integration tests.
- Coverage is reported (line + branch), but **mutation score and hardened requirement traceability are the real gates**.

GATE G5
- [ ] `node pipeline/tools/trace-check.selftest.mjs` passed before trusting the tool
- [ ] `node pipeline/tools/trace-check.mjs docs/02-spec/SPEC.md tests` lists **0 uncovered requirements**, 0 skipped tests, 0 tautologies, and 0 unknown tags
- [ ] Red baseline recorded (`docs/05-test/red-baseline.log`); failures are "not implemented", not harness errors
- [ ] Test baseline frozen at `docs/05-test/baseline.json` (`--check-baseline` passes)
- [ ] Walking skeleton e2e green
- [ ] CI config runs lint, typecheck, trace-check baseline, unit, int, e2e, a11y, and build
- [ ] `test-plan.md` lists known gaps honestly

NEVER: write placeholder `expect(true).toBe(true)` or skipped tests to satisfy traceability. Never run unallowlisted install scripts.
