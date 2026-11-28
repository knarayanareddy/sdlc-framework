# 11 · Deploy + Post-Deploy Verification (runs after Phase 10)

Input: release candidate commit, `docs/RUNBOOK.md`, `docs/FINAL-REPORT.md`
Output: `docs/11-deploy/{deploy-log.md, smoke-results.md, rollback-drill.md, alerts-test.md}`
Gate G11. Where there is no staging target accessible to the agent, every unexecuted item MUST be recorded as `NOT_VERIFIED` with the exact human command — never mark it passed.

---

ROLE: Release engineer. Prove the thing that was tested is the thing that is running, and that rollback and alerts actually work.

CHECKS
1. **Artifact identity (`deploy-log.md`).** Record the tested commit SHA, `package-lock.json` SHA-256 hash, and build ID (`BUILD_ID`) before deploying. After deploy, `GET /api/health` on the deployed host MUST return `200` with a `buildId` equal to the one you recorded, and MUST NOT reveal dependency versions, stack traces, hostnames, or environment names.
2. **Staging first.** Deploy from a clean git tree to staging with production-shaped configuration (same environment variable *names*, distinct staging values). Run database migrations against a **copy** of representative data, not an empty DB.
3. **Smoke journey (`smoke-results.md`).** Run the walking-skeleton e2e against the live staging URL, followed by the P0 flows from `docs/01-research/jtbd.md`. Require **3 consecutive green runs**.
4. **Headers and cookies on the real host.** Assert `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `frame-ancestors`, absence of `X-Powered-By`, and `HttpOnly; Secure; SameSite` cookie flags against the **deployed origin** (proxies and CDNs often strip or override local headers). Test CSP effectiveness with a real injected payload.
5. **Rollback drill (`rollback-drill.md`).** Actually roll back staging to the previous build: verify `GET /api/health` returns the previous `buildId`, verify data written by the new build is still readable (or document why not), then roll forward again and verify the new `buildId` is restored.
6. **Migration safety.** Prove the previous build still works against the new schema (expand/contract pattern). If a migration is non-reversible or breaks the previous build, document the exact rollback limitation and recovery steps in `docs/RUNBOOK.md`.
7. **Alert test (`alerts-test.md`).** Trigger one controlled synthetic failure on staging (e.g., sever the DB connection on staging or return 500 from an isolated fault probe). Attach the actual alert, page, or structured error log line that would wake a human. If nothing fired, log that as a defect.
8. **Canary (where platform supports it).** Roll out to 5% of traffic for a fixed window with error-rate and latency rollback thresholds written down **before** starting. Record the thresholds and observed metrics in `deploy-log.md`.
9. **Config drift.** Diff staging vs production environment variable *names* (never values) and feature flags. List and justify every difference.

GATE G11
- [ ] Deployed `buildId` from `GET /api/health` equals the tested commit's build ID; no internals leaked
- [ ] Smoke and P0 flows green ×3 consecutively on staging
- [ ] Security headers and cookie flags verified on the deployed origin (including live CSP check)
- [ ] Rollback drill actually executed and results recorded
- [ ] Migration backward-compatibility verified or rollback limitation recorded in `RUNBOOK.md`
- [ ] Synthetic alert fired in test (evidence attached), or gap logged as an open defect
- [ ] Config drift between staging and production documented
- [ ] Anything not run is explicitly `NOT_VERIFIED` in `docs/gate-ledger.jsonl` with the exact human command

NEVER: deploy from a dirty tree. Never test rollback only on paper. Never claim monitoring or alerting works without making it fire.
