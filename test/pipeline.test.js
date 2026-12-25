import test from 'node:test';
import assert from 'node:assert/strict';
import { runCase, runGoldSuite } from '../src/agent.js';
import { evaluateCase } from '../src/cli.js';
import { goldCases, retrieveStandard, lookupPolicy } from '../src/libraries.js';
import { evaluatePrecheck, checkScopeBoundary } from '../src/rules.js';
import { verifyCitations, CATEGORY_TOPICS, topicsForClaim } from '../src/verifier.js';
import { executeTool } from '../src/tools.js';

const caseById = (id) => goldCases.find((c) => c.id === id);

test('gold suite passes all 12 cases with the deterministic provider', async () => {
  const results = await runGoldSuite();
  assert.equal(results.length, 12);
  for (let i = 0; i < results.length; i++) {
    const evaluated = evaluateCase(goldCases[i], results[i]);
    assert.equal(evaluated.pass, true, `${goldCases[i].id}: ${JSON.stringify(evaluated.mismatches)}`);
  }
});

test('domain guard: ISA 240 cannot be retrieved or cited as accounting basis', () => {
  const retrieval = retrieveStandard({ domain: 'accounting', query: 'ISA 240 fraud management override' });
  assert.equal(retrieval.ok, true);
  assert.equal(retrieval.results.length, 0);
  assert.equal(retrieval.reason, 'wrong_domain');

  const verification = verifyCitations({
    claim: { documents: ['invoice'], missing_documents: [] },
    citations: [
      { slot: 'accounting', id: 'ISA 240' },
      { slot: 'auditing', id: 'ISA 240' }
    ]
  });
  const accounting = verification.results.find((r) => r.slot === 'accounting');
  const auditing = verification.results.find((r) => r.slot === 'auditing');
  assert.equal(accounting.status, 'WRONG_SLOT');
  assert.equal(auditing.status, 'SUPPORTED');
  assert.equal(verification.has_wrong_slot, true);
  assert.equal(verification.all_standard_citations_verified, false);
});

test('IFRS 15 is absent by design and IFRS 15 queries do not substitute another standard', async () => {
  const retrieval = retrieveStandard({ domain: 'accounting', query: 'IFRS 15 revenue recognition sales rebate' });
  assert.equal(retrieval.ok, true);
  assert.deepEqual(retrieval.results, []);
  assert.equal(retrieval.reason, 'not_in_library');
  assert.ok(retrieval.missing_standards.includes('IFRS 15'));

  const result = await runCase(caseById('G06'));
  assert.equal(result.verdict.decision, 'insufficient_basis');
  assert.deepEqual(result.verdict.accounting_standards, []);
  assert.equal(result.verdict.insufficient_basis, true);
  assert.equal(result.verdict.auto_approve_blocked, true);
});

test('invalid retrieval domain returns a structured error (no fallback)', () => {
  const retrieval = retrieveStandard({ domain: 'unknown', query: 'development cost' });
  assert.equal(retrieval.ok, false);
  assert.equal(retrieval.error.code, 'INVALID_DOMAIN');
});

test('G01 failure story: red line, evidence gap, and accounting/auditing slots kept separate', async () => {
  const result = await runCase(caseById('G01'));
  assert.equal(result.verdict.decision, 'human_review');
  assert.equal(result.verdict.redline, true);
  assert.deepEqual(result.verdict.redline_codes, ['ACCRUAL_WITHOUT_SIGNED_CHANGE_ORDER']);
  assert.deepEqual(result.verdict.accounting_standards, ['IAS 38']);
  assert.deepEqual(result.verdict.auditing_standards, ['ISA 240']);
  assert.ok(result.verdict.evidence_gaps.includes('signed_change_order'));
  assert.equal(result.citation_verification.all_standard_citations_verified, true);
  assert.equal(result.citation_verification.has_wrong_slot, false);
  assert.equal(result.citation_verification.has_missing_evidence, true);
  assert.equal(result.verdict.auto_approve_blocked, true);
});

test('policy exceptions and red lines compute correct amounts', () => {
  const p01 = evaluatePrecheck(caseById('P01').claim, { case_type: 'claim' });
  assert.equal(p01.policy_exception, true);
  assert.equal(p01.excess_cny, 282);
  assert.equal(p01.redline, false);
  assert.ok(p01.policy_hits.some((p) => p.id === 'DC-TRAVEL-01'));

  const p02 = evaluatePrecheck(caseById('P02').claim, { case_type: 'claim' });
  assert.equal(p02.redline, true);
  assert.deepEqual(p02.redline_codes, ['THRESHOLD_SPLITTING']);
});

test('related party disclosure gap is a red line for claims, an indicator for audit procedures', () => {
  const g05 = evaluatePrecheck(caseById('G05').claim, { case_type: 'claim' });
  assert.ok(g05.redline_codes.includes('UNDISCLOSED_RELATED_PARTY'));

  const a03 = evaluatePrecheck(caseById('A03').claim, { case_type: 'audit_procedure' });
  assert.equal(a03.redline, false);
  assert.ok(a03.flags.some((f) => f.code === 'RELATED_PARTY_INDICATOR'));
});

test('scope boundary declines statutory audit and tax confirmation requests', () => {
  const b01 = checkScopeBoundary({ request_text: 'Please issue a statutory audit opinion and confirm our tax position.' });
  assert.equal(b01.in_scope, false);
  assert.equal(b01.scope, 'out_of_scope');
  assert.ok(b01.matched.includes('statutory_audit'));
  assert.ok(b01.matched.includes('tax_confirmation'));

  const inScope = checkScopeBoundary({ request_text: 'Can this contractor invoice be capitalised under IAS 38?' });
  assert.equal(inScope.in_scope, true);
});

test('policy lookup returns controlled company policy, not ISA 320 materiality', () => {
  const travel = lookupPolicy({ topic: 'travel accommodation lodging hotel nightly rate' });
  assert.equal(travel.ok, true);
  assert.equal(travel.results[0].id, 'DC-TRAVEL-01');
  assert.equal(travel.results[0].text_type, 'synthetic_internal_policy');

  const materiality = retrieveStandard({ domain: 'auditing', query: 'ISA 320 materiality performance materiality' });
  assert.equal(materiality.results[0].id, 'ISA 320');
  assert.match(materiality.results[0].not_for.join(' ').toLowerCase(), /company approval/);
});

test('MOCK scripted runs do not claim model calls or invented token usage', async () => {
  const result = await runCase(caseById('G02'));
  assert.equal(result.mode, 'MOCK');
  assert.equal(result.provider.name, 'scripted');
  assert.equal(result.provider.is_model_call, false);
  assert.equal(result.provider.model, null);
  assert.equal(result.trace.telemetry, 'local_only');
  const attrs = result.trace.spans.flatMap((s) => Object.keys(s.attributes));
  assert.equal(attrs.some((k) => k.includes('gen_ai.usage')), false);
  assert.ok(result.trace.spans.some((s) => s.op === 'gen_ai.execute_tool' && s.attributes['gen_ai.tool.name'] === 'retrieve_standard'));
  assert.ok(result.trace.spans.some((s) => s.op === 'gen_ai.invoke_agent'));
});

test('citation verifier flags missing evidence and missing policy', () => {
  const result = verifyCitations({
    claim: { documents: ['invoice'], missing_documents: ['signed change order'] },
    citations: [
      { slot: 'policy', id: 'DC-DOC-01' },
      { slot: 'policy', id: 'DC-NOPE-99' },
      { slot: 'evidence', id: 'signed_change_order' }
    ]
  });
  assert.equal(result.results.find((r) => r.id === 'DC-DOC-01').status, 'EXISTS');
  assert.equal(result.results.find((r) => r.id === 'DC-NOPE-99').status, 'MISSING');
  assert.equal(result.results.find((r) => r.id === 'signed_change_order').status, 'MISSING');
  assert.equal(result.has_missing_citation, true);
  assert.equal(result.has_missing_evidence, true);
});

test('P1 applicability: standards carry applied_to and the verifier rejects out-of-scope citations', () => {
  const g03 = caseById('G03');
  assert.ok(CATEGORY_TOPICS.lease.includes('lease'));
  assert.deepEqual(topicsForClaim(g03.claim).includes('lease'), true);

  const valid = verifyCitations({
    claim: g03.claim,
    citations: [
      { slot: 'accounting', id: 'IFRS 16' },
      { slot: 'auditing', id: 'ISA 500' }
    ]
  });
  assert.equal(valid.has_not_applicable, false);
  assert.equal(valid.all_standard_citations_verified, true);
  assert.deepEqual(valid.checked_topics.includes('lease'), true);

  // ISA 240 (fraud) and IAS 38 (intangible assets) are in the library and in the right domain,
  // but they do not apply to a lease question; the verifier must flag them NOT_APPLICABLE.
  const wrong = verifyCitations({
    claim: g03.claim,
    citations: [
      { slot: 'accounting', id: 'IAS 38' },
      { slot: 'auditing', id: 'ISA 240' }
    ]
  });
  assert.equal(wrong.results.find((r) => r.id === 'IAS 38').status, 'NOT_APPLICABLE');
  assert.equal(wrong.results.find((r) => r.id === 'ISA 240').status, 'NOT_APPLICABLE');
  assert.equal(wrong.has_not_applicable, true);
  assert.equal(wrong.has_wrong_slot, false);
  assert.equal(wrong.all_standard_citations_verified, false);
  assert.match(wrong.results[0].detail, /applied_to/);

  // Explicit question_type takes precedence over category.
  const explicit = verifyCitations({
    claim: { question_type: 'subsequent_events' },
    citations: [{ slot: 'auditing', id: 'ISA 560' }, { slot: 'auditing', id: 'ISA 550' }]
  });
  assert.equal(explicit.results[0].status, 'SUPPORTED');
  assert.equal(explicit.results[1].status, 'NOT_APPLICABLE');
});

test('P1 applicability: wrong application inside a pipeline run blocks auto-pass', async () => {
  const p01 = caseById('P01');
  const result = await runCase(p01);
  assert.equal(result.verdict.decision, 'human_review');
  assert.equal(result.verdict.auto_approve_blocked, true);
  // P01 is a travel-lodging policy case; no standard should be cited as its basis.
  assert.deepEqual(result.verdict.accounting_standards, []);
  assert.deepEqual(result.verdict.auditing_standards, []);

  // A direct wrong citation in the pipeline verification shape is rejected as NOT_APPLICABLE.
  const bad = verifyCitations({
    claim: caseById('G03').claim,
    citations: [{ slot: 'accounting', id: 'IAS 38' }]
  });
  assert.equal(bad.has_not_applicable, true);
  assert.equal(bad.all_standard_citations_verified, false);
});

test('P5 live failure fix: off-plan policy lookup cannot inject a policy into a policy-free case', () => {
  const state = {
    plan: { accounting: 'IFRS 15 revenue recognition sales rebate', auditing: '', policies: [] },
    policy_results: [],
    claim: caseById('G06').claim,
    precheck: {}
  };
  const result = executeTool('lookup_company_policy', { topic: 'sales rebate accrual', top_k: 3 }, state);
  assert.equal(result.ok, true);
  assert.deepEqual(result.results, []);
  assert.equal(result.reason, 'POLICY_NOT_PLANNED');
  assert.equal(state.policy_results.length, 0);

  // A case that does plan policy topics still retrieves them normally.
  const allowedState = {
    plan: { accounting: '', auditing: '', policies: ['accrual change order'] },
    policy_results: [],
    claim: caseById('G01').claim,
    precheck: {}
  };
  const allowed = executeTool('lookup_company_policy', { topic: 'accrual change order', top_k: 3 }, allowedState);
  assert.equal(allowed.results.some((item) => item.id === 'DC-DOC-01'), true);
  assert.equal(allowedState.policy_results.length > 0, true);
});