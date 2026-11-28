#!/usr/bin/env bash
# Per-slice deterministic tripwire (Phase 06 / v2-05 Part 2 / R-11).
# Target runtime: <= 10 minutes. Never marks a missing tool as PASS (fail-closed NOT_VERIFIED).
#
# Usage:
#   pipeline/tools/tripwire.sh [--spec docs/02-spec/SPEC.md] [--tests tests]
#     [--baseline docs/05-test/baseline.json] [--freeze docs/02-spec/spec-freeze.json]
#     [--base <gitRef>] [--mutate "src/a.ts,src/b.ts"]
#     [--log docs/06-build/slice-01-tripwire.log] [--strict]
set -uo pipefail

SPEC="docs/02-spec/SPEC.md"
TESTS="tests"
BASELINE="docs/05-test/baseline.json"
FREEZE="docs/02-spec/spec-freeze.json"
BASE=""
MUTATE=""
LOG_FILE=""
STRICT=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --spec) SPEC="$2"; shift 2 ;;
    --tests) TESTS="$2"; shift 2 ;;
    --baseline) BASELINE="$2"; shift 2 ;;
    --freeze) FREEZE="$2"; shift 2 ;;
    --base) BASE="$2"; shift 2 ;;
    --mutate) MUTATE="$2"; shift 2 ;;
    --log) LOG_FILE="$2"; shift 2 ;;
    --strict) STRICT=1; shift ;;
    -h|--help)
      sed -n '2,10p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

PASS_COUNT=0
FAIL_COUNT=0
NV_COUNT=0
ROWS=()

record_row() {
  local name="$1" status="$2" detail="$3"
  ROWS+=("$(printf '%-22s | %-12s | %s' "$name" "$status" "$detail")")
  case "$status" in
    PASS) PASS_COUNT=$((PASS_COUNT + 1)) ;;
    FAIL) FAIL_COUNT=$((FAIL_COUNT + 1)) ;;
    NOT_VERIFIED) NV_COUNT=$((NV_COUNT + 1)) ;;
  esac
}

run_step() {
  local name="$1"
  shift
  echo "=== [tripwire] $name ==="
  if "$@"; then
    record_row "$name" "PASS" "$*"
  else
    record_row "$name" "FAIL" "$*"
  fi
}

has_npm_script() {
  node -e 'const p = JSON.parse(require("fs").readFileSync("package.json","utf8")); process.exit(p.scripts && p.scripts[process.argv[1]] ? 0 : 1)' "$1" 2>/dev/null
}

{
  echo "# Slice Tripwire Run ($(date -u +%Y-%m-%dT%H:%M:%SZ))"
  echo "spec=$SPEC tests=$TESTS baseline=$BASELINE freeze=$FREEZE base=${BASE:-none} strict=$STRICT"
  echo ""

  # 1. Types, lint, build
  if has_npm_script "typecheck"; then
    run_step "typecheck" npm run typecheck
  elif command -v npx >/dev/null 2>&1; then
    run_step "typecheck" npx --no-install tsc --noEmit
  else
    record_row "typecheck" "NOT_VERIFIED" "tsc not available (run: npx tsc --noEmit)"
  fi

  if has_npm_script "lint"; then
    run_step "lint" npm run lint
  else
    record_row "lint" "NOT_VERIFIED" "no lint script in package.json (run: npx eslint .)"
  fi

  if has_npm_script "build"; then
    run_step "build" npm run build
  else
    record_row "build" "NOT_VERIFIED" "no build script in package.json (run: npm run build)"
  fi

  # 2. Trace + baseline
  if [[ -f "$SPEC" && -f "$BASELINE" ]]; then
    run_step "trace-baseline" node pipeline/tools/trace-check.mjs "$SPEC" "$TESTS" --allow-uncovered --check-baseline "$BASELINE"
  elif [[ -f "$SPEC" ]]; then
    record_row "trace-baseline" "NOT_VERIFIED" "baseline missing ($BASELINE); freeze in phase 05"
  else
    record_row "trace-baseline" "NOT_VERIFIED" "spec missing ($SPEC)"
  fi

  # 3. Spec freeze check
  if [[ -f "$SPEC" && -f "$FREEZE" ]]; then
    run_step "spec-freeze" node pipeline/tools/spec-freeze.mjs verify "$SPEC" "$FREEZE"
  else
    record_row "spec-freeze" "NOT_VERIFIED" "freeze file missing ($FREEZE); run spec-freeze.mjs freeze"
  fi

  # 4. Protected paths check
  if [[ -n "$BASE" ]]; then
    run_step "protected-paths" node pipeline/tools/protected-paths-check.mjs --base "$BASE" --allow-new-tests --include-worktree
  else
    record_row "protected-paths" "NOT_VERIFIED" "no --base <gitRef> provided"
  fi

  # 5. SAST (Semgrep)
  if command -v semgrep >/dev/null 2>&1; then
    run_step "sast" semgrep --config p/owasp-top-ten --config p/typescript --error
  else
    record_row "sast" "NOT_VERIFIED" "semgrep not installed (run: semgrep --config p/owasp-top-ten --config p/typescript --error)"
  fi

  # 6. Secrets (gitleaks)
  if command -v gitleaks >/dev/null 2>&1; then
    run_step "secrets" gitleaks detect --no-banner
  else
    record_row "secrets" "NOT_VERIFIED" "gitleaks not installed (run: gitleaks detect --no-banner)"
  fi

  # 7. Dependency vulnerabilities (osv-scanner or npm audit)
  if command -v osv-scanner >/dev/null 2>&1 && [[ -f "package-lock.json" ]]; then
    run_step "dependencies" osv-scanner --lockfile package-lock.json
  elif [[ -f "package-lock.json" ]]; then
    run_step "dependencies" npm audit --audit-level=high
  else
    record_row "dependencies" "NOT_VERIFIED" "package-lock.json not present (run: osv-scanner --lockfile package-lock.json or npm audit --audit-level=high)"
  fi

  # 8. Incremental mutation testing (Stryker) on files changed in this slice
  if [[ -z "$MUTATE" && -n "$BASE" ]]; then
    MUTATE=$(git diff --name-only "$BASE" -- 'src/**/*.ts' 'src/**/*.tsx' 2>/dev/null | paste -sd, - || true)
  fi
  if [[ -n "$MUTATE" && ( -f "stryker.config.mjs" || -f "stryker.config.json" || -f "stryker.conf.json" ) ]]; then
    run_step "incremental-mutation" npx --no-install stryker run --mutate "$MUTATE"
  else
    record_row "incremental-mutation" "NOT_VERIFIED" "Stryker config or changed src files missing (run: npx stryker run --mutate \"<changed files>\")"
  fi

  # 9. Walking skeleton e2e
  if has_npm_script "test:e2e"; then
    run_step "walking-skeleton" npm run test:e2e
  else
    record_row "walking-skeleton" "NOT_VERIFIED" "no test:e2e script in package.json"
  fi

  echo ""
  echo "=== TRIPWIRE SUMMARY ==="
  printf '%-22s | %-12s | %s\n' "CHECK" "STATUS" "DETAIL"
  printf '%-22s-+-%-12s-+-%s\n' "----------------------" "------------" "----------------------------------------"
  for row in "${ROWS[@]}"; do
    echo "$row"
  done
  echo ""
  echo "passed=$PASS_COUNT  failed=$FAIL_COUNT  not_verified=$NV_COUNT"

  if [[ $FAIL_COUNT -gt 0 ]]; then
    echo "RESULT: FAIL"
    exit 1
  fi
  if [[ $STRICT -eq 1 && $NV_COUNT -gt 0 ]]; then
    echo "RESULT: FAIL (strict mode disallows NOT_VERIFIED)"
    exit 1
  fi
  if [[ $NV_COUNT -gt 0 ]]; then
    echo "RESULT: PASS_WITH_NOT_VERIFIED"
  else
    echo "RESULT: PASS"
  fi
} 2>&1 | if [[ -n "$LOG_FILE" ]]; then
  mkdir -p "$(dirname "$LOG_FILE")"
  tee "$LOG_FILE"
else
  cat
fi

exit "${PIPESTATUS[0]}"
