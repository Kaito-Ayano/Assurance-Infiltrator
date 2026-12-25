import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adaptRunResult, reviewTokenFor } from '../review-desk/lib/adapter.js';
import {
  AUDIT_SCHEMA_VERSION,
  DECISION_SCHEMA_VERSION,
  validateAuditRun,
  validateDecisionDocument,
} from '../review-desk/lib/schema.js';
import {
  applyDecisionDocument,
  buildDecisionDocument,
  buildInitialState,
} from '../review-desk/lib/decision.js';
import { layoutRelationships } from '../review-desk/lib/relationships.js';

function readRun(name) {
  const url = new URL(`../artifacts/runs/${name}`, import.meta.url);
  return JSON.parse(readFileSync(fileURLToPath(url), 'utf8'));
}

const liveG01 = adaptRunResult(readRun('G01_live_after_plan_fix.json'));
const mockA03 = adaptRunResult(readRun('A03.json'));
const mockG06 = adaptRunResult(readRun('G06.json'));

test('adapter: live G01 becomes a valid, frozen audit_run_v1 hand-off', () => {
  assert.equal(liveG01.schema_version, AUDIT_SCHEMA_VERSION);
  assert.equal(liveG01.run_id, 'run_exp-0001_ceb45978');
  assert.equal(liveG01.mode, 'live');
  assert.equal(liveG01.model.provider, 'qianfan');
  assert.equal(liveG01.model.requested, 'ernie-5.5-flash-preview');
  assert.deepEqual(liveG01.model.usage, {
    input_tokens: 8236,
    output_tokens: 1150,
    total_tokens: 9386,
    status: 'known',
    chat_calls: 3,
  });
  assert.equal(liveG01.sentry.trace_id, '6e389539dbab40199b28e871921d7a42');
  assert.equal(liveG01.sentry.hidden_cot_exposed, false);
  assert.equal(liveG01.summary.latency_ms, 8490);
  assert.equal(liveG01.summary.tool_calls, 11);
  assert.equal(liveG01.review.required, true);
  assert.equal(liveG01.review.required_role, 'audit_manager');
  assert.equal(liveG01.review.status, 'paused_for_review');
  assert.match(liveG01.review.token, /^rvw_[0-9a-f]{16}$/);
  assert.deepEqual(validateAuditRun(liveG01), { ok: true, errors: [] });

  const c = liveG01.cases[0];
  assert.equal(c.case_id, 'G01');
  assert.equal(c.claim_id, 'EXP-0001');
  assert.equal(c.verdict, 'human_review_required');
  assert.equal(c.human_review_required, true);
  assert.equal(c.rule_check.redline, true);
  assert.deepEqual(c.rule_check.redline_codes, ['ACCRUAL_WITHOUT_SIGNED_CHANGE_ORDER']);
  assert.deepEqual(c.policy_refs, ['DC-DOC-01', 'DC-RND-01']);
  assert.deepEqual(c.accounting_refs, ['IAS 38']);
  assert.deepEqual(c.audit_refs, ['ISA 240']);
  assert.equal(c.citation_verification.all_standard_citations_verified, true);
  assert.equal(c.basis_status, 'partial');
  assert.equal(c.conflict, false);
  assert.ok(c.review_reason_codes.includes('REDLINE'));
  assert.ok(c.review_reason_codes.includes('EVIDENCE_GAP'));
  assert.ok(c.limitations.some((line) => line.includes('Missing evidence: signed_change_order')));
  assert.equal(c.tool_calls.length, 11);
  assert.equal(c.relationships.shared_highlights.length, 0);
  assert.ok(c.llm_opinion.content && c.llm_opinion.content.length > 20);
  assert.equal(c.claim.vendor, 'Northridge Labs');
});

test('adapter: review token is deterministic and changes with run identity', () => {
  const again = adaptRunResult(readRun('G01_live_after_plan_fix.json'));
  assert.equal(again.review.token, liveG01.review.token);
  assert.equal(reviewTokenFor('run_a', 'G01', '2026-12-25T00:00:00Z'), reviewTokenFor('run_a', 'G01', '2026-12-25T00:00:00Z'));
  assert.notEqual(reviewTokenFor('run_a', 'G01'), reviewTokenFor('run_b', 'G01'));
});

test('adapter: formal audit_run_v1 input is passed through after validation', () => {
  const copy = adaptRunResult(liveG01);
  assert.deepEqual(copy, liveG01);
  assert.notEqual(copy, liveG01);
});

test('adapter: A03 related-party claim highlights shared address and common director', () => {
  const c = mockA03.cases[0];
  assert.equal(c.case_id, 'A03');
  assert.equal(c.question_type, 'audit_procedure');
  assert.equal(mockA03.sentry.trace_id, null);
  assert.equal(mockA03.sentry.telemetry, 'local_only');
  assert.equal(c.verdict, 'human_review_required');
  assert.equal(c.llm_opinion.source, 'scripted · no model call');
  assert.deepEqual(c.audit_refs, ['ISA 550']);
  assert.equal(c.relationships.shared_highlights.length, 2);
  assert.ok(c.relationships.shared_highlights.includes('shared:shared-address'));
  assert.ok(c.relationships.shared_highlights.includes('shared:common-director'));
  const sharedEdges = c.relationships.edges.filter((edge) => edge.shared);
  assert.equal(sharedEdges.length, 2);
  assert.ok(sharedEdges.every((edge) => edge.kind === 'shared_indicator'));
  const layout = layoutRelationships(c.relationships);
  assert.equal(layout.nodes.length, c.relationships.nodes.length);
  assert.ok(layout.edges.every((edge) => Number.isFinite(edge.x1) && Number.isFinite(edge.y2)));
  assert.ok(layout.nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y)));
});

test('adapter: G06 missing standard maps to insufficient_basis without inventing a citation', () => {
  const c = mockG06.cases[0];
  assert.equal(c.case_id, 'G06');
  assert.equal(c.verdict, 'insufficient_basis');
  assert.equal(c.basis_status, 'insufficient');
  assert.equal(c.human_review_required, true);
  assert.ok(c.review_reason_codes.includes('INSUFFICIENT_BASIS'));
  assert.deepEqual(c.accounting_refs, []);
  assert.ok(c.limitations.some((line) => line.includes('Basis status is insufficient')));
});

test('schema: malformed audit_run is rejected with safe errors', () => {
  const bad = validateAuditRun({ schema_version: 'nope', cases: [] });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((line) => line.includes('schema_version')));
  assert.ok(bad.errors.some((line) => line.includes('cases')));
  assert.throws(() => adaptRunResult({ hello: 'world' }), /Unsupported run file/);
});

test('decision validation: controlled entry, role, red-line acknowledgement and evidence list', () => {
  const baseDoc = () => ({
    schema_version: DECISION_SCHEMA_VERSION,
    run_id: liveG01.run_id,
    review_token: liveG01.review.token,
    reviewer: { role: 'audit_manager', display_name: 'Synthetic Audit Manager' },
    decisions: [
      {
        decision_id: `${liveG01.run_id}:G01`,
        case_id: 'G01',
        decision: 'reject',
        note: 'Evidence gap remains open.',
        evidence_requested: [],
        decided_at: '2026-12-25T10:00:00.000Z',
      },
    ],
  });

  assert.deepEqual(validateDecisionDocument(baseDoc(), liveG01), { ok: true, errors: [] });

  const wrongRole = baseDoc();
  wrongRole.reviewer.role = 'intern';
  assert.equal(validateDecisionDocument(wrongRole, liveG01).ok, false);

  const wrongToken = baseDoc();
  wrongToken.review_token = 'rvw_0000000000000000';
  assert.equal(validateDecisionDocument(wrongToken, liveG01).ok, false);

  const wrongKey = baseDoc();
  wrongKey.decisions[0].decision_id = 'run:other';
  assert.equal(validateDecisionDocument(wrongKey, liveG01).ok, false);

  const rejectNoNote = baseDoc();
  rejectNoNote.decisions[0].note = '   ';
  assert.equal(validateDecisionDocument(rejectNoNote, liveG01).ok, false);

  const requestNoEvidence = baseDoc();
  requestNoEvidence.decisions[0].decision = 'request_evidence';
  requestNoEvidence.decisions[0].note = 'Need the signed change order.';
  assert.equal(validateDecisionDocument(requestNoEvidence, liveG01).ok, false);

  const requestOk = structuredClone(requestNoEvidence);
  requestOk.decisions[0].evidence_requested = ['signed_change_order'];
  assert.deepEqual(validateDecisionDocument(requestOk, liveG01), { ok: true, errors: [] });

  const adoptNoAck = baseDoc();
  adoptNoAck.decisions[0].decision = 'adopt';
  adoptNoAck.decisions[0].note = 'Accepted with reservation after reading red-line evidence.';
  const noAck = validateDecisionDocument(adoptNoAck, liveG01);
  assert.equal(noAck.ok, false);
  assert.ok(noAck.errors.some((line) => line.includes('acknowledged_warnings')));

  adoptNoAck.decisions[0].acknowledged_warnings = ['REDLINE'];
  assert.deepEqual(validateDecisionDocument(adoptNoAck, liveG01), { ok: true, errors: [] });
});

test('idempotent apply: decision freezes to completed, replay is a no-op, conflicting reuse is rejected', () => {
  const initial = buildInitialState(liveG01, { now: '2026-12-25T09:00:00.000Z' });
  assert.equal(initial.status, 'paused_for_review');
  assert.equal(initial.next, 'await_review_decision');
  assert.deepEqual(initial.frozen_case_ids, ['G01']);

  const doc = buildDecisionDocument(
    liveG01,
    {
      G01: {
        decision: 'adopt',
        note: 'Reviewed the red-line evidence and accept the human-review recommendation.',
        evidence_requested: [],
        redline_acknowledged: true,
      },
    },
    { role: 'audit_manager', display_name: 'Synthetic Audit Manager' },
    { decidedAt: '2026-12-25T10:00:00.000Z' }
  );
  assert.equal(doc.decisions[0].decision_id, `${liveG01.run_id}:G01`);
  assert.deepEqual(doc.decisions[0].acknowledged_warnings, ['REDLINE']);
  assert.deepEqual(validateDecisionDocument(doc, liveG01), { ok: true, errors: [] });

  const first = applyDecisionDocument(initial, liveG01, doc, { now: '2026-12-25T10:01:00.000Z' });
  assert.equal(first.ok, true);
  assert.equal(first.applied, 1);
  assert.equal(first.replayed, 0);
  assert.equal(first.state.status, 'completed');
  assert.equal(first.state.next, 'review_complete');
  assert.equal(first.state.applied_decisions.length, 1);
  assert.equal(first.state.applied_decisions[0].reviewer_role, 'audit_manager');

  const replay = applyDecisionDocument(first.state, liveG01, doc, { now: '2026-12-25T10:05:00.000Z' });
  assert.equal(replay.ok, true);
  assert.equal(replay.applied, 0);
  assert.equal(replay.replayed, 1);
  assert.equal(replay.state.applied_decisions.length, 1);
  assert.equal(replay.state.updated_at, '2026-12-25T10:05:00.000Z');

  const conflicting = structuredClone(doc);
  conflicting.decisions[0].decision = 'reject';
  conflicting.decisions[0].note = 'Changed my mind.';
  delete conflicting.decisions[0].acknowledged_warnings;
  assert.deepEqual(validateDecisionDocument(conflicting, liveG01), { ok: true, errors: [] });
  const conflict = applyDecisionDocument(first.state, liveG01, conflicting, { now: '2026-12-25T10:10:00.000Z' });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflicts.length, 1);
  assert.ok(conflict.conflicts[0].endsWith(':G01'));
  assert.equal(conflict.state.applied_decisions.length, 1);
  assert.equal(conflict.state.applied_decisions[0].decision, 'adopt');
});

test('idempotent apply: request_evidence keeps the run paused until requested documents arrive', () => {
  const initial = buildInitialState(liveG01);
  const doc = buildDecisionDocument(
    liveG01,
    {
      G01: {
        decision: 'request_evidence',
        note: 'Obtain the signed change order or an approved exception before any accrual.',
        evidence_requested: ['signed_change_order'],
      },
    },
    { role: 'audit_manager', display_name: 'Synthetic Audit Manager' },
    { decidedAt: '2026-12-25T10:00:00.000Z' }
  );
  const result = applyDecisionDocument(initial, liveG01, doc, { now: '2026-12-25T10:01:00.000Z' });
  assert.equal(result.ok, true);
  assert.equal(result.state.status, 'paused_for_review');
  assert.equal(result.state.next, 'await_requested_evidence');
  assert.deepEqual(result.state.applied_decisions[0].evidence_requested, ['signed_change_order']);
});