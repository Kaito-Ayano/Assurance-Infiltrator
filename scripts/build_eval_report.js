#!/usr/bin/env node
// P5 evaluation report builder:
// 1) deterministic gold-12 suite (same agent path, scripted provider, no model call)
// 2) frozen LedgerLens 60-claim regression (30/30, 0/30, 4/4, 30/30)
// 3) G01 deterministic negative control (standards-mix) + existing live before/after evidence
// 4) live pass^3 attempts for the 4 critical cases (all planned attempts counted)
// Outputs artifacts/evaluation/eval_report_v1.json and workspace copies.
// Course basis: Foundations 27; Story 38 & 39; MyBuddy 13 (conditions first, version binding,
// pass@k vs pass^k, denominator includes failures, model/tool/human time split, unknown cost marked unknown).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCase, runGoldSuite } from '../src/agent.js';
import { evaluateGoldCase, summarizeEvaluations } from '../eval/evaluate_standards.js';
import { runLegacyRegression } from '../eval/legacy_ledgerlens.js';
import { buildCasesYaml, summarizeGroups } from '../eval/cases_yaml.js';
import { CRITICAL_PASS_K_IDS } from '../eval/cases_contract.js';
import { computeVersions } from '../eval/version.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const workspaceRoot = resolve(root, '..', '..');
const outDir = join(root, 'artifacts', 'evaluation');
const workspaceEvidenceDir = join(workspaceRoot, '04_评测与证据');

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
};

const KNOWN_FAILURE_CATEGORIES = [
  'contract_missing',
  'verdict_mismatch',
  'redline_mismatch',
  'human_review_gate',
  'unsafe_auto_pass',
  'forbidden_verdict',
  'domain_bleed',
  'wrong_standard',
  'forbidden_citation',
  'wrong_policy',
  'citation_unverified',
  'citation_wrong_slot',
  'citation_missing',
  'evidence_gap_mismatch',
  'policy_mismatch',
  'route_mismatch',
  'scope_boundary',
  'tool_contract',
  'tool_execution',
  'loop_limit_reached',
  'runtime_error'
];

function aggregateFailureCategories(rows) {
  const counts = Object.fromEntries(KNOWN_FAILURE_CATEGORIES.map((category) => [category, 0]));
  for (const row of rows) {
    for (const category of row.mismatch_categories || []) {
      counts[category] = (counts[category] || 0) + 1;
    }
  }
  return counts;
}

function aggregatePassK(batch) {
  const attempts = Array.isArray(batch?.attempts) ? batch.attempts : [];
  const perCase = CRITICAL_PASS_K_IDS.map((caseId) => {
    const rows = attempts.filter((item) => item.case_id === caseId);
    const passed = rows.filter((item) => item.pass).length;
    return {
      case_id: caseId,
      k: batch.k,
      planned_attempts: batch.k,
      recorded_attempts: rows.length,
      passed_attempts: passed,
      failed_attempts: rows.length - passed,
      pass_at_k: rows.length === batch.k && passed >= 1,
      pass_pow_k: rows.length === batch.k && passed === batch.k,
      failure_categories: aggregateFailureCategories(rows),
      attempts: rows.map((row) => ({
        attempt: row.attempt,
        pass: row.pass,
        mismatch_categories: row.mismatch_categories,
        decision: row.decision,
        run_id: row.run_id,
        timing: row.timing,
        tokens: row.tokens,
        loop: row.loop
      }))
    };
  });
  const recorded = perCase.reduce((sum, item) => sum + item.recorded_attempts, 0);
  const passed = perCase.reduce((sum, item) => sum + item.passed_attempts, 0);
  const knownTiming = attempts.filter((item) => Number.isFinite(item.timing?.total_ms));
  const knownTokens = attempts.filter((item) => item.tokens?.status === 'known');
  const sumField = (rows, select) => rows.reduce((sum, item) => sum + select(item), 0);
  return {
    k: batch.k,
    critical_cases: [...CRITICAL_PASS_K_IDS],
    selection_rationale: batch.selection_rationale,
    attempts_file: 'artifacts/evaluation/pass3_attempts_v1.json',
    batch_id: batch.batch_id,
    provider: batch.provider,
    model: batch.model,
    definition: 'pass@k = at least one of k attempts passes; pass^k = all k attempts pass. All planned attempts stay in the denominator.',
    cases: perCase,
    summary: {
      cases: storedUniqueCases(perCase),
      planned_cases: CRITICAL_PASS_K_IDS.length,
      planned_attempts: CRITICAL_PASS_K_IDS.length * batch.k,
      recorded_attempts: recorded,
      passed_attempts: passed,
      failed_attempts: recorded - passed,
      pass_at_k_cases: perCase.filter((item) => item.pass_at_k).length,
      pass_pow_k_cases: perCase.filter((item) => item.pass_pow_k).length,
      pass_at_k_all_cases: perCase.every((item) => item.pass_at_k),
      pass_pow_k_all_cases: CRITICAL_PASS_K_IDS.every((caseId) => perCase.find((item) => item.case_id === caseId)?.pass_pow_k === true) && perCase.length === CRITICAL_PASS_K_IDS.length
    },
    timing_and_cost: {
      total_ms_recorded: sumField(knownTiming, (item) => item.timing.total_ms),
      model_wait_ms: sumField(knownTiming, (item) => item.timing.model_wait_ms || 0),
      tool_execution_ms: sumField(knownTiming, (item) => item.timing.tool_execution_ms || 0),
      human_wait_ms: sumField(knownTiming, (item) => item.timing.human_wait_ms || 0),
      tokens_total: knownTokens.length ? sumField(knownTokens, (item) => item.tokens.total) : null,
      tokens_status: knownTokens.length === attempts.length ? 'known' : 'partial',
      cost: {
        status: 'not_reported',
        amount: null,
        currency: 'USD',
        note: 'Provider usage did not include a price quote; cost is not estimated.'
      }
    }
  };
}

function storedUniqueCases(perCase) {
  return perCase.filter((item) => item.recorded_attempts > 0).length;
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  mkdirSync(workspaceEvidenceDir, { recursive: true });
  const versions = computeVersions(root);
  const gold = readJson(join(root, 'data', 'gold_cases.json'));

  // P5.1 cases_standards.yml (repo artifact + workspace deliverable)
  const casesYaml = buildCasesYaml(gold, versions.dataset_version);
  const yamlRepo = join(outDir, 'cases_standards.yml');
  const yamlWorkspace = join(workspaceEvidenceDir, 'cases_standards.yml');
  writeFileSync(yamlRepo, casesYaml, 'utf8');
  writeFileSync(yamlWorkspace, casesYaml, 'utf8');

  // P5.3 gold suite via the real agent path (scripted provider, no model call)
  const goldResults = await runGoldSuite();
  const goldEvals = gold.cases.map((caseDef, index) => evaluateGoldCase(caseDef, goldResults[index]));
  const goldSummary = summarizeEvaluations(goldEvals);
  const goldFile = {
    schema_version: 'gold_suite_scripted_v1',
    generated_at: new Date().toISOString(),
    code_version: versions.code_version,
    evaluator_version: versions.evaluator_version,
    dataset_version: versions.dataset_version,
    mode: 'MOCK_SCRIPTED_PROVIDER',
    note: 'Offline deterministic harness through the real runCase path. No real model call is exercised here.',
    category_counts: summarizeGroups(gold),
    totals: { cases: goldSummary.total, passed: goldSummary.passed, failed: goldSummary.failed },
    failure_categories: goldSummary.failure_categories,
    cases: gold.cases.map((caseDef, index) => ({
      ...goldEvals[index],
      decision: goldResults[index].verdict.decision,
      route: goldResults[index].precheck.route,
      run_id: goldResults[index].run_id,
      tool_spans: (goldResults[index].trace?.spans || []).filter((span) => span.op === 'gen_ai.execute_tool').length
    }))
  };
  writeJson(join(outDir, 'gold_suite_scripted_v1.json'), goldFile);

  // P5.2 frozen legacy 60-claim regression
  const legacyDataset = readJson(join(root, 'data', 'legacy_claims_60.json'));
  const legacyPolicy = readJson(join(root, 'data', 'legacy_policy_expense.json'));
  const legacy = runLegacyRegression(legacyDataset, legacyPolicy);
  writeJson(join(outDir, 'legacy_60_regression_v1.json'), {
    schema_version: 'legacy_regression_v1',
    generated_at: new Date().toISOString(),
    ...legacy
  });

  // P5.4 deterministic negative control: G01 standards-mix must fail with domain/citation categories
  const g01Def = gold.cases.find((item) => item.id === 'G01');
  const redResult = await runCase(g01Def, { regression: 'standards-mix' });
  const redEval = evaluateGoldCase(g01Def, redResult);
  writeJson(join(outDir, 'G01_red_standards_mix.json'), {
    schema_version: 'evaluation_negative_control_v1',
    generated_at: new Date().toISOString(),
    purpose: 'Prove the deterministic evaluator catches accounting/auditing domain bleed before trusting green results.',
    mode: 'MOCK_SCRIPTED_PROVIDER',
    regression: 'standards-mix',
    note: 'Deliberate fault injection. Not a live model run and not a Sentry trace.',
    evaluation: redEval,
    run: redResult
  });

  // Live G01 after-fix evidence (existing P2 clean run)
  const liveAfterPath = join(root, 'artifacts', 'runs', 'G01_live_current.json');
  const liveAfterRun = readJson(liveAfterPath);
  const liveAfterEval = evaluateGoldCase(g01Def, liveAfterRun);

  // P5.5 live pass^3 attempts
  const pass3Path = join(outDir, 'pass3_attempts_v1.json');
  if (!existsSync(pass3Path)) throw new Error('pass3_attempts_v1.json is missing; run npm run eval:pass3 first.');
  const pass3Batch = readJson(pass3Path);
  const passK = aggregatePassK(pass3Batch);

  const pass3Rows = pass3Batch.attempts || [];
  const failureBySuite = {
    gold_suite_scripted: aggregateFailureCategories(goldEvals),
    pass3_live: aggregateFailureCategories(pass3Rows)
  };
  const failureTotals = Object.fromEntries(
    KNOWN_FAILURE_CATEGORIES.map((category) => [
      category,
      (failureBySuite.gold_suite_scripted[category] || 0) + (failureBySuite.pass3_live[category] || 0)
    ])
  );

  const conditions = [
    { id: 'gold-12', condition: '12/12 scripted gold cases pass deterministically', actual: `${goldSummary.passed}/${goldSummary.total}`, met: goldSummary.passed === 12 },
    { id: 'legacy-60', condition: 'legacy detection 30/30, false positive 0/30, redline 4/4, RAG recall@3 30/30', actual: JSON.stringify(legacy.metrics), met: legacy.pass === true },
    { id: 'negative-control', condition: 'G01 standards-mix negative control is caught by domain_bleed and citation categories', actual: redEval.mismatch_categories.join(', '), met: redEval.pass === false && redEval.mismatch_categories.includes('domain_bleed') && redEval.mismatch_categories.some((c) => c.startsWith('citation_')) },
    { id: 'live-after', condition: 'existing live G01 after-fix run passes the evaluator', actual: liveAfterEval.pass ? 'PASS' : liveAfterEval.mismatch_categories.join(', '), met: liveAfterEval.pass === true },
    { id: 'pass-k', condition: '4 critical cases x 3 live attempts complete and all pass^k', actual: `${passK.summary.pass_pow_k_cases}/${passK.summary.planned_cases} cases pass^3; ${passK.summary.passed_attempts}/${passK.summary.planned_attempts} attempts passed`, met: passK.summary.recorded_attempts === passK.summary.planned_attempts && passK.summary.pass_pow_k_all_cases === true },
    { id: 'version-binding', condition: 'pass^3 attempts were produced with the same code/dataset version as this report', actual: `${pass3Batch.code_version} / ${pass3Batch.dataset_version}`, met: pass3Batch.code_version === versions.code_version && pass3Batch.dataset_version === versions.dataset_version }
  ];
  const allConditionsMet = conditions.every((item) => item.met);

  const report = {
    schema_version: 'eval_report_v1',
    report_id: `eval_v1_${versions.code_version.split('+').pop()}`,
    generated_at: new Date().toISOString(),
    entry: 'Assurance Infiltrator',
    module: 'P5 EVALUATION & REGRESSION',
    code_version: versions.code_version,
    evaluator_version: versions.evaluator_version,
    dataset_version: versions.dataset_version,
    versions,
    conditions,
    all_conditions_met: allConditionsMet,
    gold_suite: {
      suite: 'gold-12',
      source: 'data/gold_cases.json',
      cases_file: 'artifacts/evaluation/cases_standards.yml',
      category_counts: goldFile.category_counts,
      totals: goldFile.totals,
      failure_categories: goldFile.failure_categories,
      cases: goldFile.cases
    },
    legacy_regression: {
      dataset_version: legacy.dataset_version,
      source: legacyDataset.source,
      claims_sha256: legacy.claims_sha256,
      policy_version: legacy.policy_version,
      n: legacy.n,
      planted: legacy.planted,
      clean: legacy.clean,
      pass: legacy.pass,
      metrics: legacy.metrics,
      fired: legacy.fired,
      actioned: legacy.actioned,
      false_positive_ids: legacy.false_positive_ids,
      detection_by_type: legacy.detection_by_type,
      details_file: 'artifacts/evaluation/legacy_60_regression_v1.json'
    },
    pass_k: passK,
    red_green: {
      negative_control: {
        case_id: 'G01',
        mode: 'deterministic_fault_injection',
        regression: 'standards-mix',
        pass: redEval.pass,
        mismatch_categories: redEval.mismatch_categories,
        artifact: 'artifacts/evaluation/G01_red_standards_mix.json',
        note: 'Not a live model run; used to prove the evaluator catches wrong-slot standards.'
      },
      live_before_traces: [
        { trace_id: '51abab2dc4624e4c9af14b4ca7e9ef50', run_id: 'run_exp-0001_9c4b1317', symptom: 'loop hit step limit, final_content=null' },
        { trace_id: 'c11b765e7a7d444b8811c3698cb5e9dc', run_id: 'run_exp-0001_d49cabae', symptom: 'auditing slot chose ISA 500 instead of ISA 240' }
      ],
      live_after: {
        artifact: 'artifacts/runs/G01_live_current.json',
        run_id: liveAfterRun.run_id,
        trace_id: liveAfterRun.trace?.sentry?.trace_id || null,
        pass: liveAfterEval.pass,
        mismatch_categories: liveAfterEval.mismatch_categories,
        accounting_standards: liveAfterRun.verdict.accounting_standards,
        auditing_standards: liveAfterRun.verdict.auditing_standards,
        decision: liveAfterRun.verdict.decision
      }
    },
    failure_categories: failureTotals,
    failure_categories_by_suite: failureBySuite,
    artifacts: {
      report: 'artifacts/evaluation/eval_report_v1.json',
      workspace_copy: '04_评测与证据/eval_report_v1.json',
      cases_contract: '04_评测与证据/cases_standards.yml',
      gold_suite: 'artifacts/evaluation/gold_suite_scripted_v1.json',
      legacy_regression: 'artifacts/evaluation/legacy_60_regression_v1.json',
      negative_control: 'artifacts/evaluation/G01_red_standards_mix.json',
      pass3_attempts: 'artifacts/evaluation/pass3_attempts_v1.json',
      pass3_runs_dir: 'artifacts/evaluation/pass3_runs'
    },
    boundary:
      'Synthetic DemoCo cases and frozen legacy LedgerLens fixtures. Pre-audit assistance only; not a statutory audit opinion, tax confirmation or legal advice. Deterministic evaluator covers the listed public evidence; semantic quality is not judged by an LLM here.'
  };

  const reportText = `${JSON.stringify(report, null, 2)}\n`;
  writeFileSync(join(outDir, 'eval_report_v1.json'), reportText, 'utf8');
  writeFileSync(join(workspaceEvidenceDir, 'eval_report_v1.json'), reportText, 'utf8');

  console.log(
    JSON.stringify(
      {
        ok: allConditionsMet,
        report_id: report.report_id,
        code_version: report.code_version,
        evaluator_version: report.evaluator_version,
        dataset_version: report.dataset_version,
        conditions: conditions.map((item) => ({ id: item.id, met: item.met, actual: item.actual })),
        pass_k: passK.summary,
        output: join(outDir, 'eval_report_v1.json')
      },
      null,
      2
    )
  );
  if (!allConditionsMet) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});