#!/usr/bin/env node
// chapman-stop: capture-recapture stop-rule calculator for Phase 08 Red Team v2
// (REVIEW-AND-V2.md §7.5, v2-08 §8.10' / R-03).
//
// Formula: N_hat = ((nA + 1) * (nB + 1)) / (m + 1) - 1
//          expected_remaining = max(0, N_hat - (nA + nB - m))
//
// Usage:
//   node pipeline/tools/chapman-stop.mjs --nA <int> --nB <int> --m <int>
//     [--round-type FULL|DIFF] [--new-findings <int>] [--full-rounds <int>] [--json]
//   node pipeline/tools/chapman-stop.mjs --runA <findingsA.json> --runB <findingsB.json>
//     [--round-type FULL|DIFF] [--new-findings <int>] [--full-rounds <int>] [--json]
//
// Exit codes:
//   0 = STOP or STOP_BUDGET_CAP (stop condition satisfied or 3 FULL rounds reached)
//   1 = CONTINUE (stop condition NOT satisfied; run another FULL round)
//   2 = invalid arguments
import fs from "node:fs";
import path from "node:path";

const CAVEAT =
  "Assumption: Chapman assumes two independent FULL hunts and equal findability per bug. " +
  "Hunters from one model family are correlated and hard bugs differ in detectability, so this estimate is optimistic.";

function flagValue(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function loadConfirmedSet(filePath) {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const items = Array.isArray(raw) ? raw : raw.findings ?? [];
  const confirmed = new Set();
  for (const item of items) {
    if (item && (item.status === "confirmed" || item.verdict === "confirmed")) {
      const key = item.fingerprint ?? item.canonicalId ?? item.id;
      if (typeof key === "string" && key.trim()) confirmed.add(key.trim());
    }
  }
  return confirmed;
}

const isCount = (n) => Number.isInteger(n) && n >= 0 && n <= 100000;

export function evaluateStop({ nA, nB, m, roundType = "FULL", newFindings = 0, fullRounds = 2 }) {
  if (![nA, nB, m, newFindings, fullRounds].every(isCount)) {
    return { valid: false, reason: "Counts must be non-negative whole numbers." };
  }
  if (roundType !== "FULL" && roundType !== "DIFF") {
    return { valid: false, reason: "--round-type must be FULL or DIFF." };
  }
  if (m > Math.min(nA, nB)) {
    return { valid: false, reason: "Overlap m cannot exceed min(nA, nB)." };
  }

  const union = nA + nB - m;
  let estimateAvailable = false;
  let estimatedTotal = null;
  let expectedRemaining = null;
  let estimateNote = "";

  if (m === 0) {
    estimateNote =
      nA + nB === 0
        ? "No estimate (nA=0, nB=0, m=0): zero findings is NOT proof of a clean codebase; run planted-bug calibration (Phase 12)."
        : "No estimate (m=0, zero overlap between runs): run another FULL round.";
  } else {
    estimateAvailable = true;
    estimatedTotal = ((nA + 1) * (nB + 1)) / (m + 1) - 1;
    expectedRemaining = Math.max(0, estimatedTotal - union);
    estimateNote = `Estimated total ${estimatedTotal.toFixed(2)}, union ${union}, expected remaining ${expectedRemaining.toFixed(2)}.`;
  }

  let decision = "CONTINUE";
  let reason = "";

  if (roundType === "DIFF") {
    decision = "CONTINUE";
    reason = "A DIFF round never counts toward the stop rule; a FULL round is required.";
  } else if (fullRounds >= 3) {
    if (newFindings === 0 && estimateAvailable && expectedRemaining <= 1) {
      decision = "STOP";
      reason = "FULL round yielded 0 new confirmed findings and expected remaining <= 1.";
    } else {
      decision = "STOP_BUDGET_CAP";
      reason =
        "Reached cap of 3 FULL rounds. Stop, report the estimate (or lack thereof), and move remaining items to NEEDS-VALIDATION.md.";
    }
  } else if (newFindings > 0) {
    decision = "CONTINUE";
    reason = `Latest FULL round found ${newFindings} new confirmed finding(s); patch (Phase 09) and run another FULL round.`;
  } else if (!estimateAvailable) {
    decision = "CONTINUE";
    reason = estimateNote;
  } else if (expectedRemaining <= 1) {
    decision = "STOP";
    reason = "FULL round yielded 0 new confirmed findings and expected remaining <= 1.";
  } else {
    decision = "CONTINUE";
    reason = `Expected remaining (${expectedRemaining.toFixed(2)}) exceeds 1; run another FULL round (up to 3).`;
  }

  return {
    valid: true,
    nA,
    nB,
    m,
    union,
    roundType,
    newFindings,
    fullRounds,
    estimateAvailable,
    estimatedTotal: estimatedTotal !== null ? Number(estimatedTotal.toFixed(2)) : null,
    expectedRemaining: expectedRemaining !== null ? Number(expectedRemaining.toFixed(2)) : null,
    decision,
    reason,
    estimateNote,
    caveat: CAVEAT,
  };
}

function main() {
  const argv = process.argv.slice(2);
  const asJson = argv.includes("--json");
  const runA = flagValue(argv, "--runA");
  const runB = flagValue(argv, "--runB");

  let nA;
  let nB;
  let m;

  if (runA && runB) {
    if (!fs.existsSync(runA) || !fs.existsSync(runB)) {
      console.error("runA or runB file not found");
      process.exit(2);
    }
    const setA = loadConfirmedSet(runA);
    const setB = loadConfirmedSet(runB);
    nA = setA.size;
    nB = setB.size;
    m = [...setA].filter((x) => setB.has(x)).length;
  } else {
    nA = Number(flagValue(argv, "--nA"));
    nB = Number(flagValue(argv, "--nB"));
    m = Number(flagValue(argv, "--m"));
  }

  const roundType = (flagValue(argv, "--round-type") ?? "FULL").toUpperCase();
  const newFindings = Number(flagValue(argv, "--new-findings") ?? "0");
  const fullRounds = Number(flagValue(argv, "--full-rounds") ?? "2");

  const res = evaluateStop({ nA, nB, m, roundType, newFindings, fullRounds });
  if (!res.valid) {
    console.error(`INVALID: ${res.reason}`);
    process.exit(2);
  }

  if (asJson) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    console.log(`rounds_full: ${res.fullRounds}  latest_round: ${res.roundType}  new_confirmed: ${res.newFindings}`);
    console.log(`counts: nA=${res.nA}  nB=${res.nB}  m=${res.m}  union=${res.union}`);
    console.log(`estimate: ${res.estimateNote}`);
    console.log(`DECISION: ${res.decision} — ${res.reason}`);
    console.log(`CAVEAT: ${res.caveat}`);
  }

  process.exit(res.decision === "CONTINUE" ? 1 : 0);
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isCli) {
  main();
}
