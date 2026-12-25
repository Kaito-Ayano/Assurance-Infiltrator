import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildGovernanceDataset,
  datasetSummary,
  parseUploadedDocuments,
  validateAuditRun,
  validateDecisionDocument,
  FOOTER_BOUNDARY,
  GOVERNANCE_REFERENCE_NOTE,
} from '../governance-bench/import.js';
import { computeMetrics } from '../governance-bench/metrics.js';
import { breadthFactorFor, buildMaturity } from '../governance-bench/maturity.js';
import { buildRiskRegister, RISK_REFERENCE_NOTE, summarizeRiskRegister } from '../governance-bench/risks.js';
import { buildPlan, planToCsv } from '../governance-bench/plan.js';
import { promoteFeedback, toJsonl } from '../scripts/promote_feedback.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const readJson = (relative) => JSON.parse(readFileSync(join(root, relative), 'utf8'));
const readText = (relative) => readFileSync(join(root, relative), 'utf8');

const g01Run = readJson('governance-bench/sample/audit_run.json');
const g01Decision = readJson('governance-bench/sample/review_decision.json');
const a03Run = readJson('governance-bench/sample/audit_run_related_party.json');
const a03Decision = readJson('governance-bench/sample/review_decision_request_evidence.json');
const clone = (value) => JSON.parse(JSON.stringify(value));

function assertNoNaN(value, path = 'root') {
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), `${path} must be finite, got ${value}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoNaN(item, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) assertNoNaN(item, `${path}.${key}`);
  }
}

function minimalRun(overrides = {}) {
  const run = clone(g01Run);
  Object.assign(run, overrides);
  return run;
}

test('governance import: classifies single, batch and invalid documents safely', () => {
  const singleRun = parseUploadedDocuments(JSON.stringify(g01Run));
  assert.equal(singleRun.ok, true);
  assert.equal(singleRun.documents.length, 1);
  assert.equal(singleRun.documents[0].kind, 'run');

  const singleDecision = parseUploadedDocuments(JSON.stringify(g01Decision));
  assert.equal(singleDecision.ok, true);
  assert.equal(singleDecision.documents[0].kind, 'decision');

  const batch = parseUploadedDocuments(JSON.stringify({ runs: [g01Run, a03Run], decisions: [g01Decision, a03Decision] }));
  assert.equal(batch.ok, true);
  assert.equal(batch.documents.length, 4);
  assert.deepEqual(batch.documents.map((item) => item.kind), ['run', 'run', 'decision', 'decision']);

  assert.equal(parseUploadedDocuments('{broken').ok, false);
  const badSchema = parseUploadedDocuments(JSON.stringify({ schema_version: 'x_bank_legacy_v0' }));
  assert.equal(badSchema.ok, false);
  assert.match(badSchema.errors[0], /Unsupported schema_version/);
});

test('governance import: validates schema, token binding, waiting decisions and conflicts', () => {
  assert.equal(validateAuditRun(g01Run).ok, true);
  assert.equal(validateAuditRun({ ...g01Run, schema_version: 'wrong' }).ok, false);

  const wrongToken = clone(g01Decision);
  wrongToken.review_token = 'rvw_not_the_run_token';
  const wrongTokenCheck = validateDecisionDocument(wrongToken, g01Run);
  assert.equal(wrongTokenCheck.ok, false);
  assert.ok(wrongTokenCheck.errors.some((error) => /review_token does not match/.test(error)));

  const wrongRole = clone(g01Decision);
  wrongRole.reviewer.role = 'auditor';
  assert.equal(validateDecisionDocument(wrongRole, g01Run).ok, false);

  const noAck = clone(g01Decision);
  delete noAck.decisions[0].acknowledged_warnings;
  const noAckCheck = validateDecisionDocument(noAck, g01Run);
  assert.equal(noAckCheck.ok, false);
  assert.ok(noAckCheck.errors.some((error) => /acknowledged_warnings must include REDLINE/.test(error)));

  // Decision loaded first: kept as waiting, not counted in metrics.
  const waiting = buildGovernanceDataset([], [a03Decision]);
  assert.equal(waiting.decisions.length, 0);
  assert.equal(waiting.waitingDecisionDocs, 1);
  assert.equal(waiting.issues[0].code, 'WAITING_FOR_RUN');
  assert.equal(computeMetrics(waiting).decisions, 0);

  // Run loaded later: the same decision binds and is counted.
  const bound = buildGovernanceDataset([a03Run], [a03Decision]);
  assert.equal(bound.issues.length, 0);
  assert.equal(bound.decisions.length, 1);
  assert.equal(bound.decisions[0].reviewer_role, 'audit_manager');
  assert.equal(datasetSummary(bound).cases, 1);

  // A second, conflicting decision for the same decision_id is rejected safely.
  const conflicting = clone(g01Decision);
  conflicting.decisions[0].decision = 'request_evidence';
  conflicting.decisions[0].note = 'Different decision for the same frozen key.';
  conflicting.decisions[0].evidence_requested = ['signed change order'];
  delete conflicting.decisions[0].acknowledged_warnings;
  const conflictDataset = buildGovernanceDataset([g01Run], [g01Decision, conflicting]);
  assert.equal(conflictDataset.decisions.length, 1);
  assert.ok(conflictDataset.issues.some((issue) => issue.code === 'DECISION_CONFLICT'));

  // Duplicate run with different content is reported.
  const duplicateRun = clone(g01Run);
  duplicateRun.created_at = '2026-12-25T09:00:00.000Z';
  const dupDataset = buildGovernanceDataset([g01Run, duplicateRun], []);
  assert.equal(dupDataset.runs.length, 1);
  assert.ok(dupDataset.issues.some((issue) => issue.code === 'DUPLICATE_RUN'));
});

test('governance metrics: live G01 + adopt decision are exact and finite', () => {
  const dataset = buildGovernanceDataset([g01Run], [g01Decision]);
  assert.equal(dataset.issues.length, 0);
  const metrics = computeMetrics(dataset);
  assertNoNaN(metrics);

  assert.equal(metrics.runs, 1);
  assert.equal(metrics.cases, 1);
  assert.equal(metrics.decisions, 1);
  assert.equal(metrics.live_runs, 1);
  assert.equal(metrics.mock_runs, 0);
  assert.equal(metrics.mode, 'live');
  assert.equal(metrics.auto_pass_rate, 0);
  assert.equal(metrics.human_review_rate, 1);
  assert.equal(metrics.override_rate, 0);
  assert.equal(metrics.evidence_request_rate, 0);
  assert.equal(metrics.citation_failure_rate, 0);
  assert.equal(metrics.tool_error_rate, 0);
  assert.equal(metrics.hitl_coverage, 1);
  assert.equal(metrics.trace_coverage, 1);
  assert.equal(metrics.grounding_coverage, 1);
  assert.equal(metrics.cost_reporting_rate, 0);
  assert.equal(metrics.evaluation_evidence_rate, 1);
  assert.equal(metrics.feedback_note_coverage, 0);
  assert.equal(metrics.latency_samples, 1);
  assert.equal(metrics.avg_latency_ms, 8891);
  assert.equal(metrics.p95_latency_ms, 8891);
  assert.equal(metrics.total_tokens, 8607);
  assert.equal(metrics.input_tokens, 7188);
  assert.equal(metrics.output_tokens, 1419);
  assert.equal(metrics.tool_calls, 9);
  assert.equal(metrics.tool_errors, 0);
  assert.equal(metrics.cost_estimate.status, 'not_reported');
  assert.equal(metrics.cost_estimate.amount, null);
  assert.equal(metrics.cost_estimate.known_runs, 0);
  assert.equal(metrics.cost_estimate.unknown_runs, 1);
  assert.deepEqual(metrics.decision_counts, { adopt: 1, reject: 0, request_evidence: 0 });
  assert.equal(metrics.pending_human_review_cases, 0);

  const withoutDecision = computeMetrics(buildGovernanceDataset([g01Run], []));
  assert.equal(withoutDecision.hitl_coverage, 0);
  assert.equal(withoutDecision.pending_human_review_cases, 1);
  assert.equal(withoutDecision.decisions, 0);
});

test('governance metrics: related-party mock with request_evidence captures feedback signal', () => {
  const metrics = computeMetrics(buildGovernanceDataset([a03Run], [a03Decision]));
  assertNoNaN(metrics);
  assert.equal(metrics.runs, 1);
  assert.equal(metrics.cases, 1);
  assert.equal(metrics.decisions, 1);
  assert.equal(metrics.mode, 'mock');
  assert.equal(metrics.trace_coverage, 0);
  assert.equal(metrics.hitl_coverage, 1);
  assert.equal(metrics.override_rate, 0);
  assert.equal(metrics.evidence_request_rate, 1);
  assert.equal(metrics.citation_failure_rate, 0);
  assert.equal(metrics.grounding_coverage, 1);
  assert.equal(metrics.evaluation_evidence_rate, 1);
  assert.equal(metrics.feedback_note_coverage, 1);
  assert.equal(metrics.non_adopt_decisions, 1);
  assert.equal(metrics.non_adopt_with_note, 1);
  assert.equal(metrics.total_tokens, 0);
  assert.equal(metrics.known_token_runs, 0);
  assert.equal(metrics.unknown_token_runs, 1);
  assert.equal(metrics.cost_estimate.status, 'not_reported');
});

test('governance metrics: empty dataset and multi-run cost/tail are NaN-free', () => {
  const empty = computeMetrics(buildGovernanceDataset([], []));
  assertNoNaN(empty);
  assert.equal(empty.runs, 0);
  assert.equal(empty.cases, 0);
  assert.equal(empty.mode, 'empty');
  assert.equal(empty.auto_pass_rate, 0);
  assert.equal(empty.hitl_coverage, 0);
  assert.equal(empty.p95_latency_ms, 0);
  assert.equal(empty.total_tokens, 0);
  assert.equal(empty.cost_estimate.status, 'not_reported');
  assert.equal(empty.cost_estimate.amount, null);

  const runWithCost = minimalRun({
    run_id: 'run_cost_known',
    created_at: '2026-12-25T03:00:00.000Z',
    summary: { latency_ms: 30000, tool_calls: 4, tool_errors: 1, cost_estimate: { status: 'estimated', amount: 0.0125, currency: 'USD' } },
    cases: [
      {
        ...clone(g01Run.cases[0]),
        case_id: 'G01',
      },
    ],
  });
  const runPartial = minimalRun({
    run_id: 'run_cost_unknown',
    created_at: '2026-12-25T03:05:00.000Z',
    cases: [clone(g01Run.cases[0])],
  });
  const metrics = computeMetrics(buildGovernanceDataset([runWithCost, runPartial], []));
  assertNoNaN(metrics);
  assert.equal(metrics.runs, 2);
  assert.equal(metrics.p95_latency_ms, 30000);
  const g01Latency = g01Run.summary.latency_ms;
  assert.equal(metrics.avg_latency_ms, (30000 + g01Latency) / 2);
  assert.equal(metrics.tool_calls, 4 + g01Run.summary.tool_calls);
  assert.equal(metrics.tool_errors, 1);
  assert.ok(Math.abs(metrics.tool_error_rate - 1 / metrics.tool_calls) < 1e-6);
  assert.equal(metrics.cost_estimate.status, 'partial');
  assert.equal(metrics.cost_estimate.amount, 0.0125);
  assert.equal(metrics.cost_estimate.currency, 'USD');
  assert.equal(metrics.cost_estimate.known_runs, 1);
  assert.equal(metrics.cost_estimate.unknown_runs, 1);
  assert.equal(metrics.cost_reporting_rate, 0.5);
});

test('governance maturity: six rule-based dimensions, breadth factor, deterministic lowest two', () => {
  const metrics = computeMetrics(buildGovernanceDataset([g01Run], [g01Decision]));
  const maturity = buildMaturity(metrics);
  assert.deepEqual(
    maturity.dimensions.map((item) => item.key),
    ['traceability', 'grounding', 'human_oversight', 'evaluation', 'cost_discipline', 'feedback_closure']
  );
  assert.deepEqual(
    maturity.dimensions.map((item) => item.score),
    [45, 45, 45, 45, 27, 23]
  );
  assert.deepEqual(maturity.dimensions.map((item) => item.raw_score), [100, 100, 100, 100, 60, 50]);
  assert.equal(maturity.dimensions[3].evidence.includes('linked eval_report_v1 on 1/1 runs'), true);
  assert.equal(maturity.dimensions[3].evidence.includes('cap 55 applies'), false);
  assert.equal(maturity.breadth_factor, 0.45);
  assert.deepEqual(maturity.lowest_two.map((item) => item.key), ['feedback_closure', 'cost_discipline']);
  assert.equal(breadthFactorFor(0), 0);
  assert.equal(breadthFactorFor(1), 0.45);
  assert.equal(breadthFactorFor(12), 1);
  assert.equal(breadthFactorFor(24), 1);
  for (const dim of maturity.dimensions) {
    assert.ok(dim.score >= 0 && dim.score <= 100);
    assert.ok(['CONTROLLED', 'DEVELOPING', 'NASCENT'].includes(dim.grade));
    assert.ok(dim.formula.length > 0 && dim.evidence.length > 0);
  }
  const again = buildMaturity(metrics);
  assert.deepEqual(again.dimensions.map((item) => item.score), maturity.dimensions.map((item) => item.score));

  const a03Maturity = buildMaturity(computeMetrics(buildGovernanceDataset([a03Run], [a03Decision])));
  assert.deepEqual(
    a03Maturity.dimensions.map((item) => item.score),
    [14, 45, 45, 45, 0, 45]
  );
  assert.deepEqual(a03Maturity.lowest_two.map((item) => item.key), ['cost_discipline', 'traceability']);
});

test('governance risk register: 12 metric-threshold risks and reference disclaimer', () => {
  const metrics = computeMetrics(buildGovernanceDataset([g01Run], [g01Decision]));
  const register = buildRiskRegister(metrics);
  assert.equal(register.length, 12);
  assert.deepEqual(register.map((item) => item.id), ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08', 'R09', 'R10', 'R11', 'R12']);
  for (const risk of register) {
    assert.ok(risk.metric && risk.threshold_display && risk.action && risk.reference);
    assert.ok(['GREEN', 'AMBER', 'RED', 'NO DATA'].includes(risk.status));
    assert.match(risk.reference, /not (an? )?audit standards?/i);
  }
  assert.deepEqual(summarizeRiskRegister(register), { GREEN: 10, AMBER: 0, RED: 2, 'NO DATA': 0 });
  const byId = Object.fromEntries(register.map((item) => [item.id, item]));
  assert.equal(byId.R01.status, 'GREEN');
  assert.equal(byId.R09.status, 'RED');
  assert.equal(byId.R11.status, 'GREEN');
  assert.equal(byId.R12.status, 'RED');
  assert.match(RISK_REFERENCE_NOTE, /not audit standards/i);
  assert.equal(RISK_REFERENCE_NOTE, GOVERNANCE_REFERENCE_NOTE);
  assert.match(FOOTER_BOUNDARY, /Synthetic demo data/);

  const a03Register = buildRiskRegister(computeMetrics(buildGovernanceDataset([a03Run], [a03Decision])));
  const a03ById = Object.fromEntries(a03Register.map((item) => [item.id, item]));
  assert.equal(a03ById.R01.status, 'RED');
  assert.equal(a03ById.R06.status, 'RED');
  assert.equal(a03ById.R09.status, 'RED');
  assert.equal(a03ById.R11.status, 'GREEN');
  assert.equal(a03ById.R12.status, 'GREEN');
  assert.equal(a03ById.R08.status, 'NO DATA');
  assert.deepEqual(summarizeRiskRegister(a03Register), { GREEN: 8, AMBER: 0, RED: 3, 'NO DATA': 1 });

  const emptyRegister = buildRiskRegister(computeMetrics(buildGovernanceDataset([], [])));
  assert.equal(emptyRegister.length, 12);
  assert.ok(emptyRegister.every((item) => item.status === 'NO DATA'));
  assert.deepEqual(summarizeRiskRegister(emptyRegister), { GREEN: 0, AMBER: 0, RED: 0, 'NO DATA': 12 });
});

test('governance plan: 6 tasks, 3 milestones, auto-priority follows two lowest dimensions', () => {
  const metrics = computeMetrics(buildGovernanceDataset([g01Run], [g01Decision]));
  const maturity = buildMaturity(metrics);
  const plan = buildPlan(metrics, maturity, { asOf: '2026-12-25' });
  assert.equal(plan.schema_version, 'governance_plan_v1');
  assert.equal(plan.as_of, '2026-12-25');
  assert.equal(plan.tasks.length, 6);
  assert.equal(plan.milestones.length, 3);
  assert.deepEqual(plan.milestones.map((item) => item.id), ['M1', 'M2', 'M3']);
  assert.deepEqual(plan.priority_dimensions.map((item) => item.key), ['feedback_closure', 'cost_discipline']);
  assert.equal(plan.tasks.filter((task) => task.auto_priority).length, 2);
  assert.deepEqual(plan.tasks.filter((task) => task.auto_priority).map((task) => task.dimension), ['feedback_closure', 'cost_discipline']);
  assert.deepEqual(plan.tasks.slice(0, 2).map((task) => task.milestone), ['M1', 'M1']);
  assert.equal(plan.tasks[0].task_id, 'T01');
  assert.equal(plan.tasks[0].due_day, 14);
  assert.equal(plan.tasks[0].due_date, '2027-01-08');
  assert.equal(plan.tasks[1].due_date, '2027-01-24');
  assert.equal(plan.tasks[5].due_day, 90);
  assert.equal(plan.tasks[5].due_date, '2027-03-25');
  for (const milestone of plan.milestones) {
    assert.equal(milestone.task_ids.length, 2);
    assert.match(milestone.due_date, /^2027-/);
  }
  for (const task of plan.tasks) {
    assert.ok(task.owner_role && task.evidence_link && task.acceptance && task.trigger);
    assert.ok(task.dimension_score >= 0 && task.dimension_score <= 100);
  }
  const evaluationTask = plan.tasks.find((task) => task.dimension === 'evaluation');
  assert.equal(evaluationTask.evidence_link.startsWith('artifacts/evaluation/eval_report_v1.json'), true);
  assert.equal(evaluationTask.evidence_link.includes('(P5 target)'), false);
  for (const task of plan.tasks) {
    const pathPart = task.evidence_link.split(' → ')[0];
    assert.equal(existsSync(join(root, pathPart)), true, `evidence link must point to a real file: ${pathPart}`);
  }
  assert.equal(/\p{Script=Han}/u.test(JSON.stringify(plan)), false, 'plan JSON must be English-only');
  assert.equal(/\p{Script=Han}/u.test(planToCsv(plan)), false, 'plan CSV must be English-only');

  const csv = planToCsv(plan);
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, 7);
  assert.match(lines[0], /^task_id,priority,auto_priority,dimension/);
  assert.match(lines[1], /^T01,1,true,feedback_closure,23,M1,14,2027-01-08/);
  assert.match(lines[2], /^T02,2,true,cost_discipline,27,M1,30,2027-01-24/);
  assert.match(lines[6], /^T06,6,false,evaluation,45,M3,90,2027-03-25/);

  const a03Plan = buildPlan(
    computeMetrics(buildGovernanceDataset([a03Run], [a03Decision])),
    buildMaturity(computeMetrics(buildGovernanceDataset([a03Run], [a03Decision]))),
    { asOf: '2026-12-25' }
  );
  assert.deepEqual(a03Plan.priority_dimensions.map((item) => item.key), ['cost_discipline', 'traceability']);
  assert.deepEqual(a03Plan.tasks.filter((task) => task.auto_priority).map((task) => task.dimension), ['cost_discipline', 'traceability']);
  assert.notDeepEqual(a03Plan.priority_dimensions, plan.priority_dimensions);
});

test('feedback promotion: only noted reject/request_evidence become human-confirmed candidates', () => {
  const accepted = promoteFeedback(a03Run, a03Decision);
  assert.equal(accepted.ok, true);
  assert.equal(accepted.candidates.length, 1);
  const candidate = accepted.candidates[0];
  assert.equal(candidate.schema_version, 'feedback_candidate_v1');
  assert.equal(candidate.run_id, a03Run.run_id);
  assert.equal(candidate.case_id, 'A03');
  assert.equal(candidate.decision, 'request_evidence');
  assert.equal(candidate.decision_id, `${a03Run.run_id}:A03`);
  assert.match(candidate.note, /related-party register/);
  assert.deepEqual(candidate.evidence_requested, ['related-party register', 'signed conflict assessment']);
  assert.equal(candidate.human_confirmation_required, true);
  assert.equal(candidate.human_confirmed, false);
  assert.equal(candidate.trace_id, null);
  assert.equal(candidate.run_mode, 'mock');
  assert.equal(candidate.case_snapshot.citation_verified, true);
  assert.ok(candidate.candidate_id.startsWith('fb_'));
  assert.equal(toJsonl(accepted.candidates).trim().split('\n').length, 1);

  // Adopt decisions are skipped, even with a note.
  const adoptResult = promoteFeedback(g01Run, g01Decision);
  assert.equal(adoptResult.ok, true);
  assert.equal(adoptResult.candidates.length, 0);
  assert.equal(adoptResult.skipped.adopt, 1);

  // A reject with a note is accepted and keeps the rejection reason.
  const rejectDoc = clone(g01Decision);
  rejectDoc.decisions[0].decision = 'reject';
  rejectDoc.decisions[0].note = 'Citation is attached to the wrong standard slot; reject the recommendation.';
  delete rejectDoc.decisions[0].acknowledged_warnings;
  const rejectResult = promoteFeedback(g01Run, rejectDoc);
  assert.equal(rejectResult.ok, true);
  assert.equal(rejectResult.candidates.length, 1);
  assert.equal(rejectResult.candidates[0].decision, 'reject');
  assert.equal(rejectResult.candidates[0].human_confirmation_required, true);
  assert.equal(rejectResult.candidates[0].human_confirmed, false);

  // Validation failures do not produce candidates.
  const missingNote = clone(a03Decision);
  missingNote.decisions[0].note = '   ';
  const missingResult = promoteFeedback(a03Run, missingNote);
  assert.equal(missingResult.ok, false);
  assert.equal(missingResult.candidates.length, 0);
  assert.ok(missingResult.errors.some((error) => /note is required/.test(error)));

  const wrongRun = promoteFeedback(g01Run, a03Decision);
  assert.equal(wrongRun.ok, false);
  assert.ok(wrongRun.errors.some((error) => /review_token does not match|run_id does not match/.test(error)));
});

test('feedback CLI writes regression_candidates.jsonl with human confirmation flags', () => {
  const tmpDir = join(root, 'artifacts', 'tmp', 'governance-test');
  const outFile = join(tmpDir, 'regression_candidates.jsonl');
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });
  try {
    const result = spawnSync(
      process.execPath,
      [
        join(root, 'scripts', 'promote_feedback.js'),
        '--run',
        join(root, 'governance-bench', 'sample', 'audit_run_related_party.json'),
        '--decision',
        join(root, 'governance-bench', 'sample', 'review_decision_request_evidence.json'),
        '--out',
        outFile,
      ],
      { cwd: root, encoding: 'utf8' }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(outFile), true);
    const lines = readFileSync(outFile, 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);
    const record = JSON.parse(lines[0]);
    assert.equal(record.schema_version, 'feedback_candidate_v1');
    assert.equal(record.human_confirmation_required, true);
    assert.equal(record.human_confirmed, false);
    assert.equal(record.decision, 'request_evidence');
    const cliSummary = JSON.parse(result.stdout);
    assert.equal(cliSummary.ok, true);
    assert.equal(cliSummary.accepted, 1);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('governance evidence artifacts exist and are NaN-free', () => {
  const diagnostic = readJson('artifacts/governance/G01_governance_diagnostic_v1.json');
  const related = readJson('artifacts/governance/A03_mock_governance_diagnostic_v1.json');
  const plan = readJson('artifacts/governance/governance_plan_v1.json');
  const csv = readText('artifacts/governance/governance_plan_v1.csv');
  assert.equal(diagnostic.schema_version, 'governance_diagnostic_v1');
  assert.equal(diagnostic.metrics.runs, 1);
  assert.equal(diagnostic.maturity.dimensions.length, 6);
  assert.equal(diagnostic.risks.length, 12);
  assert.equal(diagnostic.plan.tasks.length, 6);
  assert.match(diagnostic.boundary, /Synthetic demo data/);
  assert.match(diagnostic.governance_reference_note, /not audit standards/i);
  assert.equal(JSON.stringify(diagnostic).includes('NaN'), false);
  assert.equal(JSON.stringify(related).includes('NaN'), false);
  assert.equal(plan.tasks.length, 6);
  assert.equal(plan.milestones.length, 3);
  assert.equal(csv.trim().split('\n').length, 7);
  for (const [name, text] of [
    ['G01 diagnostic', JSON.stringify(diagnostic)],
    ['A03 diagnostic', JSON.stringify(related)],
    ['plan JSON', JSON.stringify(plan)],
    ['plan CSV', csv],
  ]) {
    assert.equal(/\p{Script=Han}/u.test(text), false, `${name} must contain no Chinese characters`);
  }
});