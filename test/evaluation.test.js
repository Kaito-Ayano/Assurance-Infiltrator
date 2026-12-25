import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runCase } from '../src/agent.js';
import { goldCases } from '../src/libraries.js';
import { buildCitationsFromState } from '../src/tools.js';
import { evaluateGoldCase, summarizeEvaluations } from '../eval/evaluate_standards.js';
import { runLegacyRegression } from '../eval/legacy_ledgerlens.js';
import { computeVersions } from '../eval/version.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const workspaceRoot = resolve(root, '..', '..');
const readJson = (relative) => JSON.parse(readFileSync(join(root, relative), 'utf8'));
const readText = (relative) => readFileSync(join(root, relative), 'utf8');
const readWorkspaceJson = (relative) => JSON.parse(readFileSync(join(workspaceRoot, relative), 'utf8'));
const readWorkspaceText = (relative) => readFileSync(join(workspaceRoot, relative), 'utf8');
const caseById = (id) => goldCases.find((item) => item.id === id);

function fakeLiveProvider(steps) {
  const queue = [...steps];
  return {
    name: 'fake-live',
    providerName: 'fake-regression',
    model: 'fake-regression',
    chatSpans: [],
    observeToolResult() {},
    async next({ state }) {
      const step = queue.shift();
      if (!step) return { tool_calls: [], content: 'Fake live provider finished.' };
      return step(state);
    }
  };
}

test('P5 report: eval_report_v1 is bound to current code, evaluator and dataset versions', () => {
  const report = readWorkspaceJson('04_评测与证据/eval_report_v1.json');
  const repoCopy = readJson('artifacts/evaluation/eval_report_v1.json');
  const versions = computeVersions(root);
  assert.deepEqual(report, repoCopy);
  assert.equal(report.schema_version, 'eval_report_v1');
  assert.equal(report.code_version, versions.code_version);
  assert.equal(report.evaluator_version, versions.evaluator_version);
  assert.equal(report.dataset_version, versions.dataset_version);
  assert.equal(report.all_conditions_met, true);
  assert.equal(report.conditions.every((item) => item.met === true), true);
  assert.equal(report.gold_suite.totals.cases, 12);
  assert.equal(report.gold_suite.totals.passed, 12);
  assert.equal(report.gold_suite.totals.failed, 0);
  assert.deepEqual(report.gold_suite.category_counts, { accounting: 5, auditing: 3, policy_redline: 2, boundary: 2 });
  assert.equal(report.legacy_regression.pass, true);
  assert.equal(report.pass_k.summary.planned_cases, 4);
  assert.equal(report.pass_k.summary.planned_attempts, 12);
  assert.equal(report.pass_k.summary.recorded_attempts, 12);
  assert.equal(report.pass_k.summary.passed_attempts, 12);
  assert.equal(report.pass_k.summary.failed_attempts, 0);
  assert.equal(report.pass_k.summary.pass_pow_k_all_cases, true);
  assert.equal(report.pass_k.summary.pass_pow_k_cases, 4);
  assert.equal(report.pass_k.summary.pass_at_k_cases, 4);
  assert.equal(report.failure_categories_by_suite.pass3_live.citation_missing, 0);
  assert.equal(report.boundary.includes('not a statutory audit opinion'), true);
});

test('P5 contract and archived batches: 12 gold cases; failed first batch kept in history', () => {
  const yaml = readWorkspaceText('04_评测与证据/cases_standards.yml');
  const gold = readJson('data/gold_cases.json');
  assert.equal(gold.cases.length, 12);
  assert.equal(gold.cases.every((item) => yaml.includes(`id: "${item.id}"`)), true);
  assert.match(yaml, /schema_version: "cases_standards_v1"/);
  assert.match(yaml, /category_counts: \{"accounting":5,"auditing":3,"policy_redline":2,"boundary":2\}/);
  assert.match(yaml, /forbidden:/);
  assert.match(yaml, /required:/);

  const finalBatch = readJson('artifacts/evaluation/pass3_attempts_v1.json');
  const report = readJson('artifacts/evaluation/eval_report_v1.json');
  assert.equal(finalBatch.batch_id, report.pass_k.batch_id);
  assert.equal(finalBatch.code_version, report.code_version);
  assert.equal(finalBatch.dataset_version, report.dataset_version);
  assert.equal(finalBatch.summary.failed_attempts, 0);

  const failedBatch = readJson('artifacts/evaluation/pass3_attempts_batch1_failed.json');
  assert.equal(failedBatch.summary.planned_attempts, 12);
  assert.equal(failedBatch.summary.recorded_attempts, 12);
  assert.equal(failedBatch.summary.passed_attempts, 6);
  assert.equal(failedBatch.summary.failed_attempts, 6);
  assert.deepEqual(failedBatch.summary.pass_pow_k_cases, ['B01']);
  const categories = new Set(failedBatch.attempts.flatMap((attempt) => attempt.mismatch_categories || []));
  assert.equal(categories.has('citation_missing'), true);
  assert.equal(categories.has('evidence_gap_mismatch'), true);
  assert.equal(categories.has('wrong_standard'), true);
  assert.equal(categories.has('citation_unverified'), true);

  const secondBatch = readJson('artifacts/evaluation/pass3_attempts_batch2_after_runtime_fixes.json');
  assert.equal(secondBatch.summary.passed_attempts, 12);
  assert.equal(secondBatch.summary.failed_attempts, 0);
});

test('P5 deterministic evaluator: 12 scripted gold cases pass and G01 negative control fails red', async () => {
  const results = [];
  for (const caseDef of goldCases) results.push(await runCase(caseDef));
  const rows = goldCases.map((caseDef, index) => evaluateGoldCase(caseDef, results[index]));
  const summary = summarizeEvaluations(rows);
  assert.equal(summary.total, 12);
  assert.equal(summary.passed, 12);
  assert.equal(summary.failed, 0);
  assert.deepEqual(summary.failure_categories, {});

  const g01 = caseById('G01');
  const red = await runCase(g01, { regression: 'standards-mix' });
  const redEval = evaluateGoldCase(g01, red);
  assert.equal(redEval.pass, false);
  for (const category of [
    'domain_bleed',
    'wrong_standard',
    'forbidden_citation',
    'citation_unverified',
    'citation_wrong_slot',
    'citation_missing'
  ]) {
    assert.equal(redEval.mismatch_categories.includes(category), true, `missing red category ${category}`);
  }
  assert.equal(red.verdict.accounting_standards.includes('ISA 240'), true);
});

test('P5 legacy regression: frozen 60-claim LedgerLens baseline keeps all old metrics', () => {
  const claims = readJson('data/legacy_claims_60.json');
  const policies = readJson('data/legacy_policy_expense.json');
  const result = runLegacyRegression(claims, policies);
  assert.equal(result.n, 60);
  assert.equal(result.planted, 30);
  assert.equal(result.clean, 30);
  assert.equal(result.claims_sha256, '9e8c811bcaa4952cc49339c80eb8b4be5b8c7e72d9ff8ec96da95bc12726e01e');
  assert.equal(result.pass, true);
  assert.deepEqual(result.metrics.detection, { passed: 30, total: 30, rate: 1 });
  assert.deepEqual(result.metrics.false_positive, { flagged: 0, total: 30, rate: 0 });
  assert.deepEqual(result.metrics.redline_capture, { passed: 4, total: 4, rate: 1 });
  assert.deepEqual(result.metrics.rag_recall_at_3, { passed: 30, total: 30, rate: 1 });
  assert.deepEqual(result.false_positive_ids, []);
});

test('Story 39 regression (G01): repeated verify_citations for documents cannot overwrite standard/gap verification', async () => {
  const caseDef = caseById('G01');
  const steps = [
    () => ({
      tool_calls: [
        { id: 'c1', name: 'lookup_company_policy', arguments: { topic: 'accrual change order' } },
        { id: 'c2', name: 'lookup_company_policy', arguments: { topic: 'r&d capitalisation' } },
        { id: 'c3', name: 'retrieve_standard', arguments: { domain: 'accounting', query: 'development expenditure capitalisation intangible asset software' } },
        { id: 'c4', name: 'retrieve_standard', arguments: { domain: 'auditing', query: 'fraud risk management override journal entry testing' } }
      ]
    }),
    (state) => ({ tool_calls: [{ id: 'c5', name: 'verify_citations', arguments: { citations: buildCitationsFromState(state) } }] }),
    (state) => ({
      tool_calls: [
        {
          id: 'c6',
          name: 'verify_citations',
          arguments: { citations: state.claim.documents.map((id) => ({ slot: 'evidence', id })) }
        }
      ]
    }),
    () => ({ tool_calls: [], content: 'Human review required: red line and missing signed change order.' })
  ];
  const result = await runCase(caseDef, { provider: fakeLiveProvider(steps) });
  assert.equal(result.mode, 'LIVE');
  assert.equal(result.tool_calls.filter((call) => call.name === 'verify_citations').length, 2);
  assert.equal(result.citations.some((item) => item.slot === 'accounting' && item.id === 'IAS 38'), true);
  assert.equal(result.citations.some((item) => item.id === 'signed_change_order'), true);
  assert.equal(result.citation_verification.all_standard_citations_verified, true);
  assert.equal(result.citation_verification.has_missing_evidence, true);
  const evaluated = evaluateGoldCase(caseDef, result);
  assert.equal(evaluated.pass, true, JSON.stringify(evaluated.mismatches));
});

test('Story 39 regression (P02): off-plan standards are refused by the RAG boundary and canonical citations ignore model noise', async () => {
  const caseDef = caseById('P02');
  const steps = [
    () => ({
      tool_calls: [
        { id: 'p1', name: 'lookup_company_policy', arguments: { topic: 'approval matrix threshold split invoice' } },
        { id: 'p2', name: 'lookup_company_policy', arguments: { topic: 'red line threshold splitting' } },
        { id: 'p3', name: 'retrieve_standard', arguments: { domain: 'accounting', query: 'office fit-out capitalisation property plant and equipment split invoices' } },
        { id: 'p4', name: 'retrieve_standard', arguments: { domain: 'auditing', query: 'threshold splitting multiple invoices below approval threshold fraud risk' } }
      ]
    }),
    () => ({
      tool_calls: [
        {
          id: 'p5',
          name: 'verify_citations',
          arguments: {
            citations: [
              { slot: 'accounting', id: 'IAS 16' },
              { slot: 'auditing', id: 'ISA 240' },
              { slot: 'policy', id: 'DC-APPR-01' },
              { slot: 'policy', id: 'DC-REDLINE-01' },
              { slot: 'evidence', id: 'EXP-0008' }
            ]
          }
        }
      ]
    }),
    () => ({ tool_calls: [], content: 'Threshold splitting is a red line and requires human review.' })
  ];
  const result = await runCase(caseDef, { provider: fakeLiveProvider(steps) });
  assert.equal(result.retrieval.accounting, null);
  assert.equal(result.retrieval.auditing, null);
  assert.deepEqual(result.verdict.accounting_standards, []);
  assert.deepEqual(result.verdict.auditing_standards, []);
  assert.equal(result.verdict.decision, 'human_review');
  assert.equal(result.tool_calls.some((call) => call.name === 'retrieve_standard' && call.result?.reason === 'SLOT_NOT_PLANNED'), true);
  assert.equal(result.citations.every((item) => item.slot !== 'evidence'), true);
  const evaluated = evaluateGoldCase(caseDef, result);
  assert.equal(evaluated.pass, true, JSON.stringify(evaluated.mismatches));
});

test('Story 39 regression (P02): a tool-less final answer is grounded by the workflow guard before acceptance', async () => {
  const caseDef = caseById('P02');
  const steps = [
    () => ({ tool_calls: [], content: 'Premature recommendation without checking any controlled tool.' }),
    () => ({ tool_calls: [], content: 'Grounded final answer after controlled policy lookups and verification.' })
  ];
  const result = await runCase(caseDef, { provider: fakeLiveProvider(steps) });
  assert.equal(result.mode, 'LIVE');
  assert.equal(result.loop.steps_used, 2);
  assert.equal(result.loop.workflow_grounding_guard_calls, 3);
  assert.equal(result.loop.final_content, 'Grounded final answer after controlled policy lookups and verification.');
  assert.deepEqual(result.verdict.policy_ids, ['DC-APPR-01', 'DC-REDLINE-01']);
  assert.equal(result.verdict.decision, 'human_review');
  assert.equal(result.tool_calls.filter((call) => call.source === 'workflow_grounding_guard').length, 3);
  assert.equal(result.tool_calls.some((call) => call.source === 'workflow_grounding_guard' && call.name === 'verify_citations'), true);
  const evaluated = evaluateGoldCase(caseDef, result);
  assert.equal(evaluated.pass, true, JSON.stringify(evaluated.mismatches));
});

test('Story 39 regression (G06): verifying the absent IFRS 15 and claim id does not poison canonical citations', async () => {
  const caseDef = caseById('G06');
  const steps = [
    () => ({
      tool_calls: [
        {
          id: 'g1',
          name: 'retrieve_standard',
          arguments: { domain: 'accounting', query: 'IFRS 15 revenue recognition sales rebate' }
        }
      ]
    }),
    () => ({
      tool_calls: [
        {
          id: 'g2',
          name: 'verify_citations',
          arguments: {
            citations: [
              { slot: 'accounting', id: 'IFRS 15' },
              { slot: 'evidence', id: 'EXP-0006' }
            ]
          }
        }
      ]
    }),
    () => ({ tool_calls: [], content: 'Insufficient basis: IFRS 15 is not in the controlled library.' })
  ];
  const result = await runCase(caseDef, { provider: fakeLiveProvider(steps) });
  assert.equal(result.verdict.decision, 'insufficient_basis');
  assert.deepEqual(result.verdict.accounting_standards, []);
  assert.deepEqual(result.citations, []);
  assert.equal(result.citation_verification.all_standard_citations_verified, true);
  assert.equal(result.citation_verification.has_missing_citation, false);
  const evaluated = evaluateGoldCase(caseDef, result);
  assert.equal(evaluated.pass, true, JSON.stringify(evaluated.mismatches));
});

test('P5 -> P4 link: governance samples carry eval_report_v1 evidence and refreshed maturity/risk outputs', () => {
  const g01 = readJson('governance-bench/sample/audit_run.json');
  const a03 = readJson('governance-bench/sample/audit_run_related_party.json');
  assert.equal(g01.evaluation.schema_version, 'eval_report_v1');
  assert.equal(a03.evaluation.schema_version, 'eval_report_v1');
  assert.equal(g01.evaluation.overall_pass, true);
  assert.equal(g01.evaluation.pass_k.pass_pow_k_cases, 4);

  const diagnostic = readJson('artifacts/governance/G01_governance_diagnostic_v1.json');
  assert.equal(diagnostic.metrics.evaluation_evidence_rate, 1);
  const dims = Object.fromEntries(diagnostic.maturity.dimensions.map((item) => [item.key, item.score]));
  assert.equal(dims.evaluation, 45);
  const risks = Object.fromEntries(diagnostic.risks.map((item) => [item.id, item.status]));
  assert.equal(risks.R11, 'GREEN');
  const evaluationTask = diagnostic.plan.tasks.find((task) => task.dimension === 'evaluation');
  assert.equal(evaluationTask.evidence_link.startsWith('artifacts/evaluation/eval_report_v1.json'), true);
  assert.equal(JSON.stringify(diagnostic.plan).includes('(P5 target)'), false);
});