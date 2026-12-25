#!/usr/bin/env node
// Refresh governance-bench/sample/* from the current ReviewDesk hand-offs so P5 -> P4 evidence
// is bound to the same run_id, review token and code version as the frozen hand-off.
// A03 remains a scripted MOCK case; the decision is a synthetic demo decision (request_evidence).

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const readJson = (rel) => JSON.parse(readFileSync(join(root, rel), 'utf8'));
const writeJson = (rel, value) => writeFileSync(join(root, rel), `${JSON.stringify(value, null, 2)}\n`, 'utf8');

const govDir = 'governance-bench/sample';
const oldLiveDecision = readJson(`${govDir}/review_decision.json`);
const oldA03Decision = readJson(`${govDir}/review_decision_request_evidence.json`);

const liveRun = readJson('artifacts/review_handoff/G01/audit_run.json');
const a03Run = readJson('artifacts/review_handoff/A03/audit_run.json');
const liveCase = liveRun.cases[0];
const a03Case = a03Run.cases[0];

writeJson(`${govDir}/audit_run.json`, liveRun);
writeJson(`${govDir}/audit_run_related_party.json`, a03Run);

const liveDecision = {
  schema_version: 'review_decision_v1',
  run_id: liveRun.run_id,
  review_token: liveRun.review.token,
  reviewer: oldLiveDecision.reviewer,
  decisions: [{
    decision_id: `${liveRun.run_id}:${liveCase.case_id}`,
    case_id: liveCase.case_id,
    decision: 'adopt',
    note: oldLiveDecision.decisions[0].note,
    evidence_requested: [],
    decided_at: oldLiveDecision.decisions[0].decided_at,
    acknowledged_warnings: oldLiveDecision.decisions[0].acknowledged_warnings || ['REDLINE']
  }]
};
const a03Decision = {
  schema_version: 'review_decision_v1',
  run_id: a03Run.run_id,
  review_token: a03Run.review.token,
  reviewer: oldA03Decision.reviewer,
  decisions: [{
    decision_id: `${a03Run.run_id}:${a03Case.case_id}`,
    case_id: a03Case.case_id,
    decision: 'request_evidence',
    note: oldA03Decision.decisions[0].note,
    evidence_requested: oldA03Decision.decisions[0].evidence_requested,
    decided_at: oldA03Decision.decisions[0].decided_at
  }]
};
writeJson(`${govDir}/review_decision.json`, liveDecision);
writeJson(`${govDir}/review_decision_request_evidence.json`, a03Decision);

console.log(JSON.stringify({
  ok: true,
  live: { run_id: liveRun.run_id, token: liveRun.review.token, eval_version: liveRun.evaluation?.code_version || null, case: liveCase.case_id },
  a03: { run_id: a03Run.run_id, token: a03Run.review.token, eval_version: a03Run.evaluation?.code_version || null, case: a03Case.case_id, mode: a03Run.mode }
}, null, 2));