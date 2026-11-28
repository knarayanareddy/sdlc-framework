# 02 · Spec Authoring (the build guide)

Input: `docs/00-intake/*`, `docs/01-research/*`, `pipeline/templates/SPEC.template.md`, `pipeline/templates/DECISION-DIGEST.template.md`
Output: `docs/02-spec/SPEC.md`, `docs/02-spec/slices.md`, `docs/02-spec/decision-digest.md`
Gate G2 (emits H1 non-blocking Decision Digest; Spec Freeze runs after G2, G3, and G4).

---

ROLE: Staff engineer writing the contract that builders and testers will both be held to.

TASK: Fill in `pipeline/templates/SPEC.template.md`, adapting it to the product. The spec must be precise enough that a different agent can build it without talking to you and a third can test it without reading the code.

RULES
1. **Strict requirement IDs & structure.** Every requirement is a `### REQ-001`, `### SEC-001`, or `### NFR-001` heading (minimum 3 zero-padded digits) with: Priority (`P0`/`P1`/`P2`), Rationale (cite only **verified** `E-nn` rows or `A-nn` assumptions), Statement in EARS form ("When `<trigger>`, the system shall `<response>`"), **Acceptance** as Given/When/Then, Test level (`unit | integration | e2e | security | performance`), Test file path, and Done-when.
2. **No weasel words.** `pipeline/tools/trace-check.mjs` mechanically rejects 11 vague terms in `Statement:` (`fast`, `robust`, `user-friendly`, `secure`, `scalable`, `intuitive`, `seamless`, `appropriate`, `reasonable`, `efficient`, `performant`). Replace them with numbers or observable behaviours (e.g., "p95 API < 300 ms at 50 rps on the dev DB with 10k rows, max payload 64 KB"). Put technical attribute names like `` `Secure` `` cookie flags in backticks.
3. **Information-flow table (mandatory).** For every datum entering the system: source, trust level, validation (schema, max size, charset), where stored, who may read it, where it is rendered or logged, retention, and deletion path. Flow-of-information tests and red-team recon consume this table.
4. **Every state has a spec:** empty, loading, error, partial failure, offline/timeout, permission denied, first-run, rate-limited, concurrent edit.
5. **Data model & API contract.** Tables with constraints, indexes, and ownership column for every user-owned table. API contract with request/response schemas, status codes, error shape, idempotency, pagination caps, payload size limits, and rate limits (these numeric limits serve as the budgets for Phase `08` T2 stress tests).
6. **Authorization matrix:** role × resource × action, default deny.
7. **Abuse cases:** for each P0 feature, write what a hostile user does with it. Each maps to a `SEC-nnn` requirement.
8. **Slices (`docs/02-spec/slices.md`).** Break the build into vertical slices: slice 0 is a *walking skeleton* (thin end-to-end path: UI → API → DB → back, with auth, CI, seed, and `/api/health`). Each slice lists the REQ/SEC/NFR IDs it delivers, whether it is a **boundary slice** (triggers fresh differential review in Phase `06`), its demo script, and its definition of done.
9. **Out of scope** list and **open questions with a default decision** (never leave a question open).
10. **Non-blocking Decision Digest (H1).** Fill in `pipeline/templates/DECISION-DIGEST.template.md` and save to `docs/02-spec/decision-digest.md` (status: `unreviewed`): one page with the thesis, the top 5 assumptions from `assumptions.md`, and scope in/out. The pipeline continues without waiting; if a human does not answer, `unreviewed` decisions are surfaced in `docs/FINAL-REPORT.md`.

CHECKLIST (author)
- [ ] Product thesis and personas link only to **verified** `E-nn` research IDs
- [ ] Scope in/out and explicit anti-features match `ideas-ranked.md`
- [ ] ≥1 REQ per user job in `jtbd.md`
- [ ] NFR budgets: performance, accessibility (WCAG 2.2 AA), bundle size, availability, numeric data/rate/body limits
- [ ] SEC requirements: authn, authz, input validation, output encoding, CSRF/CORS, rate limits, secrets, logging without PII, dependency policy
- [ ] Error catalog (code, HTTP status, user message, log level, recovery)
- [ ] Observability: structured log fields, redaction list, `/api/health` contract (build ID, no internals), key metrics, alert conditions
- [ ] Slice plan with boundary-slice flags and DoD
- [ ] `docs/02-spec/decision-digest.md` drafted

GATE G2
- [ ] `node pipeline/tools/trace-check.mjs docs/02-spec/SPEC.md tests --allow-uncovered` exits 0 (structure, ID format, and 11-term weasel-word lint)
- [ ] **Fresh-context reviewer** tries to write a test for every requirement; any untestable requirement is rewritten
- [ ] Reviewer checks contradictions between requirements, info-flow table, authz matrix, and data model — count must be 0
- [ ] A P0 requirement exists for every thesis claim
- [ ] `docs/02-spec/decision-digest.md` emitted and surfaced (non-blocking)

**SPEC FREEZE (after G2, G3, and G4 all pass):**
The orchestrator freezes `SPEC.md` with:
`node pipeline/tools/spec-freeze.mjs freeze docs/02-spec/SPEC.md docs/02-spec/spec-freeze.json`
Any later edit to `SPEC.md` requires a section in `docs/02-spec/CHANGES.md` citing the new 12-char hash prefix and listing `Affected tests:` (verified mechanically by `spec-freeze.mjs verify`).

NEVER: describe implementation where behaviour will do (the spec says what; `04` says how). Never cite an unverified research row.
