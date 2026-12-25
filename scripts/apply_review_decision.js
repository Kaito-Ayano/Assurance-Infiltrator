#!/usr/bin/env node
// Apply a review_decision_v1 document to a paused run state, idempotently.
// Usage:
//   node scripts/apply_review_decision.js --run-dir <dir> --decision <review_decision.json> [--out <state.json>]
// The directory must contain audit_run.json and state.json produced by build_review_handoff.js.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { applyDecisionDocument } from '../review-desk/lib/decision.js';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      args[token.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

if (process.argv.includes('--help')) {
  console.log('Usage: node scripts/apply_review_decision.js --run-dir <dir> --decision <review_decision.json> [--out <state.json>]');
  process.exit(0);
}

const args = parseArgs(process.argv.slice(2));
if (!args['run-dir'] || !args.decision) {
  console.error('Usage: node scripts/apply_review_decision.js --run-dir <dir> --decision <review_decision.json> [--out <state.json>]');
  process.exit(2);
}

const runDir = resolve(args['run-dir']);
const auditPath = join(runDir, 'audit_run.json');
const statePath = join(runDir, 'state.json');
const decisionPath = resolve(args.decision);
const outPath = args.out ? resolve(args.out) : statePath;

if (!existsSync(auditPath) || !existsSync(statePath)) {
  console.error('audit_run.json or state.json is missing in the run directory. Run build_review_handoff.js first.');
  process.exit(2);
}

const auditRun = JSON.parse(readFileSync(auditPath, 'utf8'));
const state = JSON.parse(readFileSync(statePath, 'utf8'));
const doc = JSON.parse(readFileSync(decisionPath, 'utf8'));

const result = applyDecisionDocument(state, auditRun, doc, { now: new Date().toISOString() });
if (!result.ok) {
  console.log(JSON.stringify({ ok: false, errors: result.errors, applied: 0, replayed: 0 }, null, 2));
  process.exit(1);
}

writeFileSync(outPath, `${JSON.stringify(result.state, null, 2)}\n`, 'utf8');
console.log(
  JSON.stringify(
    {
      ok: true,
      run_id: result.state.run_id,
      status: result.state.status,
      next: result.state.next,
      applied_this_call: result.applied,
      replayed_this_call: result.replayed,
      applied_total: result.state.applied_decisions.length,
      frozen_cases: result.state.frozen_case_ids.length,
      out_state: outPath,
    },
    null,
    2
  )
);