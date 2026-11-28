# 04 · Architecture + Threat Model (security by design)

Input: `docs/02-spec/SPEC.md`, `docs/00-control/guardrails.md`
Output: `docs/04-architecture/{architecture.md, adrs/*.md, threat-model.md, authz-matrix.md, dependency-vetting.md}`
Gate G4. Runs in parallel with 03; feeds Spec Freeze once G2, G3, and G4 pass.

---

ROLE: Principal engineer and application security architect.

TASK
1. **architecture.md**: modules and boundaries, request lifecycle, data lifecycle, error handling strategy, background jobs, caching, configuration and secrets. Include a diagram (Mermaid) with **trust boundaries drawn explicitly** (browser | edge | app server | DB | third parties).
2. **ADRs** (one file each): framework choices, auth approach, validation library (e.g. zod at every boundary), ORM usage rules (parameterized only), session/token design, file handling, rate-limit store. Each lists options considered, decision, consequences.
3. **Threat model** (`threat-model.md`):
   - For every entry point (route, server action, form, webhook, file upload, query param, header, cookie, third-party callback, env var, DB content that came from users): STRIDE analysis and 1–3 concrete abuse cases.
   - Attack-class sweep, to be reused by Phase `08` red team: injection (SQL, command, template, header, log), authN/session, access control (IDOR, BOLA, function-level, mass assignment), data isolation (tenant bleed through caches, logs, errors, search, exports), SSRF and open redirect, XSS/CSRF/clickjacking/CORS, deserialization and prototype pollution, business-logic abuse (races, replay, negative amounts, state skipping), resource exhaustion (unbounded lists, regex, uploads, N+1, expensive queries, amplification), supply chain, secrets leakage, and, **only if the app calls an LLM**, prompt injection, tool abuse, and exfiltration.
   - Each threat → control → the `SEC-nnn` requirement that enforces it → the test file that proves it. Add any missing SEC requirements to `SPEC.md` *before* Spec Freeze (or via `docs/02-spec/CHANGES.md` if after freeze).
4. **authz-matrix.md**: role × resource × action, default deny, plus how each cell is enforced (middleware, query scoping, DB constraint). Specify *query-level* ownership scoping, not just route guards.
5. **Resource limits:** numeric caps for body size, upload size and type, pagination max, per-user and per-IP rate limits, query timeouts, concurrency caps, and response size (referenced by Phase `08` T2 stress tests).
6. **dependency-vetting.md (feeds Phase 00 install policy):** for each non-trivial dependency: maintainer activity, last release, weekly downloads, install/postinstall scripts, known advisories, licence, and whether a ~20-line implementation would be safer.
   - Lockfile committed; exact versions; `osv-scanner` / `npm audit --audit-level=high` policy.
   - **Lifecycle-script allowlist:** installs default to `npm install --ignore-scripts` (Phase `00`). Maintain an explicit `## Install-Script Allowlist` table (`package | version | script | reason required | reviewer`) for any package that genuinely requires install scripts (e.g. native addons or browser binaries). No package may run install scripts without a row here.
7. **Security headers and cookies:** CSP (nonce-based where feasible; no `frame-ancestors` gaps), HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `poweredByHeader: false`, and `HttpOnly; Secure; SameSite` cookies.
8. **Logging and privacy:** structured logs; explicit redaction list; no secrets, tokens, or raw PII; audit log for security-relevant events; `/api/health` contract returning build ID with no internal versions, stack traces, hostnames, or env names.

GATE G4 (fresh reviewer)
- [ ] Every entry point in `SPEC.md`'s info-flow table has ≥1 abuse case
- [ ] Every threat maps to a `SEC-nnn` ID and a planned test file
- [ ] Authz matrix has no blank cells
- [ ] All resource limits are numeric
- [ ] `dependency-vetting.md` includes the explicit `Install-Script Allowlist` feeding Phase `00` guardrails
- [ ] Reviewer attempts three abuse paths on paper and finds none unaddressed

After G2, G3, and G4 all pass, the orchestrator executes Spec Freeze (`node pipeline/tools/spec-freeze.mjs freeze docs/02-spec/SPEC.md docs/02-spec/spec-freeze.json`).

NEVER: leave "TBD" in controls. Never rely on client-side checks as a control. Never allow unvetted install scripts.
