#!/usr/bin/env node
// P8.2 schema validation gate: standards pack, hand-off samples, governance inputs,
// frozen evaluation report and generated governance diagnostic must all validate together.
// Usage: npm run validate:schemas

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateAuditRun, validateDecisionDocument } from '../review-desk/lib/schema.js';
import { validateDecisionDocument as validateGovDecision, buildGovernanceDataset } from '../governance-bench/import.js';
import { computeVersions } from '../eval/version.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const readJson = (rel) => JSON.parse(readFileSync(join(root, rel), 'utf8'));

const checks = [];
const check = (name, condition, detail = '') => {
  checks.push({ name, pass: Boolean(condition), detail });
};

// 1. Standards pack
try {
  const standards = readJson('data/standards.json');
  const items = [...(standards.accounting || []), ...(standards.auditing || [])];
  check('standards.count', items.length === 16, `${items.length} standards (${(standards.accounting || []).length} accounting + ${(standards.auditing || []).length} auditing)`);
  check('standards.domains', items.every((s) => ['accounting', 'auditing'].includes(s.domain)), 'accounting/auditing only');
  check('standards.applied_to', items.every((s) => Array.isArray(s.applied_to) && s.applied_to.length > 0), 'all standards carry applied_to');
} catch (error) {
  check('standards.parse', false, error.message);
}

// 2. ReviewDesk samples
for (const rel of ['review-desk/sample/audit_run.json', 'review-desk/sample/audit_run_related_party.json', 'review-desk/sample/audit_run_gold_batch.json']) {
  try {
    const doc = readJson(rel);
    const result = validateAuditRun(doc);
    check(`audit_run:${rel}`, result.ok, result.ok ? `${doc.cases?.length || 0} case(s)` : result.errors.join('; '));
  } catch (error) {
    check(`audit_run:${rel}`, false, error.message);
  }
}

// 3. Governance inputs and dataset reconciliation
const govPairs = [
  ['governance-bench/sample/audit_run.json', 'governance-bench/sample/review_decision.json'],
  ['governance-bench/sample/audit_run_related_party.json', 'governance-bench/sample/review_decision_request_evidence.json']
];
const datasetRuns = [];
const datasetDecisions = [];
for (const [runRel, decisionRel] of govPairs) {
  try {
    const run = readJson(runRel);
    const decision = readJson(decisionRel);
    const runCheck = validateAuditRun(run);
    check(`gov_run:${runRel}`, runCheck.ok, runCheck.ok ? run.run_id : runCheck.errors.join('; '));
    const decisionCheck = validateGovDecision(decision, run);
    check(`gov_decision:${decisionRel}`, decisionCheck.ok, decisionCheck.ok ? `${decision.decisions?.length || 0} decision(s)` : decisionCheck.errors.join('; '));
    datasetRuns.push(run);
    datasetDecisions.push(decision);
  } catch (error) {
    check(`gov_pair:${runRel}`, false, error.message);
  }
}
try {
  const dataset = buildGovernanceDataset(datasetRuns, datasetDecisions);
  const errors = (dataset.issues || []).filter((issue) => issue.severity === 'error');
  check('gov_dataset', errors.length === 0, errors.length ? errors.map((e) => e.message || JSON.stringify(e)).join('; ') : `${dataset.runs.length} run(s), ${dataset.decisions.length} decision(s)`);
} catch (error) {
  check('gov_dataset', false, error.message);
}

// 4. Frozen evaluation report + version binding
try {
  const versions = computeVersions(root);
  const report = readJson('artifacts/evaluation/eval_report_v1.json');
  const workspaceReport = readJson('../../04_评测与证据/eval_report_v1.json');
  check('eval.version_binding', report.code_version === versions.code_version && report.evaluator_version === versions.evaluator_version && report.dataset_version === versions.dataset_version, report.code_version);
  check('eval.workspace_copy', JSON.stringify(report) === JSON.stringify(workspaceReport), 'repo copy matches workspace copy');
  check('eval.conditions', report.all_conditions_met === true && (report.conditions || []).every((c) => c.met === true), `${(report.conditions || []).filter((c) => c.met).length}/${(report.conditions || []).length} conditions`);
  check('eval.gold', report.gold_suite?.totals?.cases === 12 && report.gold_suite?.totals?.passed === 12 && report.gold_suite?.totals?.failed === 0, JSON.stringify(report.gold_suite?.totals));
  check('eval.pass_k', report.pass_k?.summary?.recorded_attempts === 12 && report.pass_k?.summary?.passed_attempts === 12 && report.pass_k?.summary?.pass_pow_k_all_cases === true, JSON.stringify(report.pass_k?.summary));
  const pass3 = readJson('artifacts/evaluation/pass3_attempts_v1.json');
  check('eval.pass3_batch', pass3.batch_id === report.pass_k?.batch_id && pass3.code_version === versions.code_version, pass3.batch_id);
} catch (error) {
  check('eval.parse', false, error.message);
}

// 5. Governance diagnostic outputs
try {
  const diag = readJson('artifacts/governance/G01_governance_diagnostic_v1.json');
  check('gov_diag.schema', diag.schema_version === 'governance_diagnostic_v1', diag.source || '');
  check('gov_diag.dimensions', (diag.maturity?.dimensions || []).length === 6, `${(diag.maturity?.dimensions || []).length} dimensions`);
  check('gov_diag.risks', (diag.risks || []).length === 12, `${(diag.risks || []).length} risks`);
  check('gov_diag.plan', (diag.plan?.tasks || []).length >= 1, `${(diag.plan?.tasks || []).length} tasks`);
  const a03 = readJson('artifacts/governance/A03_mock_governance_diagnostic_v1.json');
  check('gov_diag.a03', a03.schema_version === 'governance_diagnostic_v1' && a03.source.includes('MOCK'), a03.source);
} catch (error) {
  check('gov_diag.parse', false, error.message);
}

// 6. Run state artifact written by the CLI
try {
  const state = readJson('artifacts/runs/G01_live_current.json');
  check('live_run.current', state.mode === 'LIVE' && state.provider?.is_model_call === true && Boolean(state.trace?.sentry?.trace_id), `${state.run_id} trace=${state.trace?.sentry?.trace_id || 'none'}`);
  check('live_run.not_applicable_clean', state.citation_verification?.has_not_applicable === false && state.citation_verification?.all_standard_citations_verified === true, 'P1 applicability check clean on live G01');
} catch (error) {
  check('live_run.parse', false, error.message);
}

const failed = checks.filter((item) => !item.pass);
console.log(JSON.stringify({ ok: failed.length === 0, total: checks.length, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
if (failed.length) process.exitCode = 1;