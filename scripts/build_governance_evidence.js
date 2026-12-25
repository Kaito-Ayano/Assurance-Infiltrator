#!/usr/bin/env node
// Build reproducible GovernanceBench evidence JSON/CSV from the checked-in samples.
// Output: artifacts/governance/*.json and *.csv (E: project directory).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGovernanceDataset, FOOTER_BOUNDARY, GOVERNANCE_REFERENCE_NOTE } from '../governance-bench/import.js';
import { computeMetrics } from '../governance-bench/metrics.js';
import { buildMaturity } from '../governance-bench/maturity.js';
import { buildRiskRegister } from '../governance-bench/risks.js';
import { buildPlan, planToCsv } from '../governance-bench/plan.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outDir = join(root, 'artifacts', 'governance');
mkdirSync(outDir, { recursive: true });

const readJson = (relative) => JSON.parse(readFileSync(join(root, relative), 'utf8'));
const asOf = '2026-12-25';

function buildCase(label, runFile, decisionFile) {
  const run = readJson(runFile);
  const decision = readJson(decisionFile);
  const dataset = buildGovernanceDataset([run], [decision]);
  if (dataset.issues.some((issue) => issue.severity === 'error')) {
    throw new Error(`${label}: governance dataset has validation issues: ${JSON.stringify(dataset.issues)}`);
  }
  const metrics = computeMetrics(dataset);
  const maturity = buildMaturity(metrics);
  const risks = buildRiskRegister(metrics);
  const plan = buildPlan(metrics, maturity, { asOf });
  const diagnostic = {
    schema_version: 'governance_diagnostic_v1',
    generated_at: new Date().toISOString(),
    entry: 'Assurance Infiltrator',
    module: '03 GOVERNANCE',
    source: label,
    as_of: asOf,
    dataset: {
      runs: dataset.runs.map((item) => ({
        run_id: item.run_id,
        run_mode: item.mode,
        created_at: item.created_at || null,
        review_status: item.review?.status || null,
        case_count: Array.isArray(item.cases) ? item.cases.length : 0,
        trace_id: item.sentry?.trace_id || null,
      })),
      decision_count: dataset.decisions.length,
      issues: dataset.issues,
    },
    metrics,
    maturity,
    risks,
    plan,
    boundary: FOOTER_BOUNDARY,
    governance_reference_note: GOVERNANCE_REFERENCE_NOTE,
  };
  return { dataset, metrics, maturity, risks, plan, diagnostic };
}

const live = buildCase(
  'G01 LIVE + ADOPT',
  'governance-bench/sample/audit_run.json',
  'governance-bench/sample/review_decision.json'
);
const related = buildCase(
  'A03 MOCK + REQUEST (synthetic decision demo)',
  'governance-bench/sample/audit_run_related_party.json',
  'governance-bench/sample/review_decision_request_evidence.json'
);

const files = {
  g01Diagnostic: join(outDir, 'G01_governance_diagnostic_v1.json'),
  a03Diagnostic: join(outDir, 'A03_mock_governance_diagnostic_v1.json'),
  planJson: join(outDir, 'governance_plan_v1.json'),
  planCsv: join(outDir, 'governance_plan_v1.csv'),
};
writeFileSync(files.g01Diagnostic, `${JSON.stringify(live.diagnostic, null, 2)}\n`, 'utf8');
writeFileSync(files.a03Diagnostic, `${JSON.stringify(related.diagnostic, null, 2)}\n`, 'utf8');
writeFileSync(files.planJson, `${JSON.stringify(live.plan, null, 2)}\n`, 'utf8');
writeFileSync(files.planCsv, planToCsv(live.plan), 'utf8');

console.log(
  JSON.stringify(
    {
      ok: true,
      as_of: asOf,
      g01: {
        metrics: {
          runs: live.metrics.runs,
          cases: live.metrics.cases,
          decisions: live.metrics.decisions,
          hitl_coverage: live.metrics.hitl_coverage,
          p95_latency_ms: live.metrics.p95_latency_ms,
          total_tokens: live.metrics.total_tokens,
          cost_status: live.metrics.cost_estimate.status,
        },
        dimensions: live.maturity.dimensions.map((item) => `${item.key}:${item.score}`),
        risks: live.risks.reduce((acc, item) => ({ ...acc, [item.status]: (acc[item.status] || 0) + 1 }), {}),
        priority: live.plan.priority_dimensions,
      },
      a03: {
        dimensions: related.maturity.dimensions.map((item) => `${item.key}:${item.score}`),
        risks: related.risks.reduce((acc, item) => ({ ...acc, [item.status]: (acc[item.status] || 0) + 1 }), {}),
        priority: related.plan.priority_dimensions,
      },
      files,
    },
    null,
    2
  )
);