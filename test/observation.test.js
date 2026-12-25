import test from 'node:test';
import assert from 'node:assert/strict';
import { buildObservation } from '../src/observation.js';
import { evaluatePrecheck } from '../src/rules.js';
import { ToolError } from '../src/tools.js';
import { goldCases } from '../src/libraries.js';

const g01 = goldCases.find((c) => c.id === 'G01');

test('Observation filters raw claim fields before the model sees them', () => {
  const observation = buildObservation('get_claim', { ok: true, claim: g01.claim });
  assert.equal(observation.status, 'ok');
  assert.match(observation.summary, /EXP-0001/);
  assert.equal(observation.facts.claim_id, 'EXP-0001');
  assert.deepEqual(observation.facts.missing_documents, ['signed change order']);
  assert.ok(observation.omitted_fields.includes('description'));
  assert.ok(observation.omitted_fields.includes('submitted_by'));
  assert.ok(observation.omitted_fields.includes('approver'));
  assert.equal(observation.next_action, 'answer_user');
  const serialized = JSON.stringify(observation);
  assert.equal(serialized.includes('scope change was agreed by email'), false);
  assert.equal(serialized.includes('M. Chen'), false);
});

test('Observation compresses deterministic rules and policy lookups with omitted_fields', () => {
  const precheck = evaluatePrecheck(g01.claim, { case_type: g01.case_type });
  const rulesObs = buildObservation('evaluate_expense_rules', { ok: true, ...precheck });
  assert.equal(rulesObs.facts.redline, true);
  assert.deepEqual(rulesObs.facts.redline_codes, ['ACCRUAL_WITHOUT_SIGNED_CHANGE_ORDER']);
  assert.ok(rulesObs.omitted_fields.includes('policy_hits[].text'));
  assert.equal(rulesObs.next_action, 'answer_user');

  const policyObs = buildObservation('lookup_company_policy', {
    ok: true,
    results: [{
      id: 'DC-DOC-01', version: '1.0', title: 'Documentation', keywords: ['secret-keyword'],
      source_url: 'internal://democo/policies/DC-DOC-01', text_type: 'synthetic_internal_policy',
      score: 100, sections: [{ ref: '§4.2', text: 'Signed change order required.' }]
    }]
  });
  assert.equal(policyObs.facts.results[0].id, 'DC-DOC-01');
  assert.deepEqual(policyObs.facts.results[0].sections, [{ ref: '§4.2', text: 'Signed change order required.' }]);
  assert.ok(policyObs.omitted_fields.includes('results[].keywords'));
  assert.ok(policyObs.omitted_fields.includes('results[].source_url'));
  assert.equal(JSON.stringify(policyObs).includes('secret-keyword'), false);
  assert.equal(JSON.stringify(policyObs).includes('internal://democo'), false);
});

test('Observation marks missing controlled standards as fallback, not substitution', () => {
  const observation = buildObservation('retrieve_standard', {
    ok: true,
    results: [],
    reason: 'not_in_library',
    missing_standards: ['IFRS 15'],
    note: 'The named standard is not in the controlled library; do not substitute another standard.'
  });
  assert.equal(observation.status, 'ok');
  assert.equal(observation.next_action, 'fallback_answer');
  assert.deepEqual(observation.facts.missing_standards, ['IFRS 15']);
  assert.match(observation.summary, /Do not substitute another standard/);
});

test('Observation converts tool errors to safe business messages without stack traces', () => {
  const error = new ToolError('MISSING_ARGUMENT', 'claim_id is required.');
  const observation = buildObservation('get_claim', null, error);
  assert.equal(observation.status, 'error');
  assert.equal(observation.facts.error_code, 'MISSING_ARGUMENT');
  assert.equal(observation.next_action, 'ask_clarification');
  assert.ok(observation.omitted_fields.includes('stack'));
  assert.equal(JSON.stringify(observation).includes('at '), false);
});