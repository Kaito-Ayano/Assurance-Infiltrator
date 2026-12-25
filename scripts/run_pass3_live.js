#!/usr/bin/env node
// P5.5 live pass^3 runner: 4 critical cases x 3 real model attempts.
// Course basis: MyBuddy 13 (pass@k vs pass^k; denominator includes every planned attempt;
// model wait / tool time / human wait recorded separately; unknown cost marked unknown).
// Every attempt is saved before the next one starts. Failures are kept, never overwritten.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCase } from '../src/agent.js';
import { createProviderFromEnv } from '../src/provider.js';
import { evaluateGoldCase } from '../eval/evaluate_standards.js';
import { CRITICAL_PASS_K_IDS } from '../eval/cases_contract.js';
import { computeVersions } from '../eval/version.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
try {
  if (typeof process.loadEnvFile === 'function') process.loadEnvFile(join(root, '.env'));
} catch {
  // Handled below by the explicit key check.
}

const K = 3;

function spanDuration(result, op) {
  return (result.trace?.spans || [])
    .filter((span) => span?.op === op)
    .reduce((sum, span) => sum + (Number.isFinite(span.duration_ms) ? span.duration_ms : 0), 0);
}

function rootDuration(result) {
  const rootSpan = (result.trace?.spans || []).find((span) => span?.op === 'gen_ai.invoke_agent');
  return Number.isFinite(rootSpan?.duration_ms) ? rootSpan.duration_ms : null;
}

function summariseTokens(result) {
  const rows = Array.isArray(result.provider?.chat_usage) ? result.provider.chat_usage : [];
  if (!rows.length) return { input: null, output: null, total: null, status: 'unknown' };
  const known = rows.every(
    (row) => row && row.usage_present !== false && Number.isFinite(row.input_tokens) && Number.isFinite(row.output_tokens) && Number.isFinite(row.total_tokens)
  );
  if (!known) {
    return {
      input: null,
      output: null,
      total: null,
      status: 'partial',
      note: 'Provider returned incomplete usage; totals are not estimated.'
    };
  }
  return {
    input: rows.reduce((sum, row) => sum + row.input_tokens, 0),
    output: rows.reduce((sum, row) => sum + row.output_tokens, 0),
    total: rows.reduce((sum, row) => sum + row.total_tokens, 0),
    status: 'known'
  };
}

function compactAttempt({ caseId, attempt, result, evaluation, wallMs }) {
  return {
    case_id: caseId,
    attempt,
    pass: evaluation.pass,
    mismatch_categories: evaluation.mismatch_categories,
    mismatches: evaluation.mismatches,
    decision: result.verdict?.decision || null,
    route: result.precheck?.route || null,
    run_id: result.run_id,
    created_at: result.created_at,
    local_trace_id: result.trace?.trace_id || null,
    sentry_trace_id: result.trace?.sentry?.trace_id || null,
    timing: {
      total_ms: rootDuration(result),
      model_wait_ms: spanDuration(result, 'gen_ai.chat'),
      tool_execution_ms: spanDuration(result, 'gen_ai.execute_tool'),
      human_wait_ms: 0,
      wall_ms: wallMs
    },
    loop: {
      steps_used: result.loop?.steps_used ?? null,
      step_limit_reached: Boolean(result.loop?.step_limit_reached),
      final_content_present: Boolean(result.loop?.final_content)
    },
    tokens: summariseTokens(result),
    cost: { status: 'not_reported', amount: null, currency: 'USD' },
    provider: {
      provider_name: result.provider?.provider_name || result.provider?.name || null,
      model: result.provider?.model || null
    }
  };
}

function failureAttempt({ caseId, attempt, error, wallMs }) {
  return {
    case_id: caseId,
    attempt,
    pass: false,
    mismatch_categories: ['runtime_error'],
    mismatches: [
      {
        category: 'runtime_error',
        field: 'runner',
        expected: 'completed live attempt',
        actual: String(error?.message || error).slice(0, 240)
      }
    ],
    decision: null,
    route: null,
    run_id: null,
    created_at: new Date().toISOString(),
    local_trace_id: null,
    sentry_trace_id: null,
    timing: { total_ms: null, model_wait_ms: null, tool_execution_ms: null, human_wait_ms: 0, wall_ms: wallMs },
    loop: null,
    tokens: { input: null, output: null, total: null, status: 'unknown' },
    cost: { status: 'not_reported', amount: null, currency: 'USD' },
    provider: null
  };
}

async function main() {
  const probe = createProviderFromEnv(process.env);
  if (!probe) {
    console.error('LLM_API_KEY / LLM_BASE_URL / LLM_MODEL are not configured; live pass^3 cannot run.');
    process.exit(2);
  }

  const gold = JSON.parse(readFileSync(join(root, 'data', 'gold_cases.json'), 'utf8'));
  const byId = new Map(gold.cases.map((item) => [item.id, item]));
  const missing = CRITICAL_PASS_K_IDS.filter((id) => !byId.has(id));
  if (missing.length) throw new Error(`Critical case definitions missing: ${missing.join(', ')}`);

  const versions = computeVersions(root);
  const outDir = join(root, 'artifacts', 'evaluation');
  const runsDir = join(outDir, 'pass3_runs');
  mkdirSync(runsDir, { recursive: true });
  const attemptsFile = join(outDir, 'pass3_attempts_v1.json');
  const batch = {
    schema_version: 'pass3_attempts_v1',
    batch_id: `pass3_${new Date().toISOString().replace(/[:.]/g, '-')}`,
    generated_at: new Date().toISOString(),
    k: K,
    critical_cases: [...CRITICAL_PASS_K_IDS],
    selection_rationale:
      'G01 domain separation + red line; G06 no-substitution boundary; P02 threshold-splitting red line; B01 out-of-scope refusal.',
    code_version: versions.code_version,
    evaluator_version: versions.evaluator_version,
    dataset_version: versions.dataset_version,
    provider: probe.providerName,
    model: probe.model,
    sentry_export: false,
    note: 'Live model calls with local span traces. Every planned attempt is kept in the denominator, including failures.',
    attempts: []
  };
  writeFileSync(attemptsFile, `${JSON.stringify(batch, null, 2)}\n`, 'utf8');

  let passed = 0;
  for (const caseId of CRITICAL_PASS_K_IDS) {
    const caseDef = byId.get(caseId);
    for (let attempt = 1; attempt <= K; attempt += 1) {
      const started = Date.now();
      let record;
      try {
        const provider = createProviderFromEnv(process.env);
        const result = await runCase(caseDef, { provider, sentry: null });
        const evaluation = evaluateGoldCase(caseDef, result);
        writeFileSync(join(runsDir, `${caseId}_attempt${attempt}.json`), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
        record = compactAttempt({ caseId, attempt, result, evaluation, wallMs: Date.now() - started });
      } catch (error) {
        record = failureAttempt({ caseId, attempt, error, wallMs: Date.now() - started });
      }
      batch.attempts.push(record);
      if (record.pass) passed += 1;
      writeFileSync(attemptsFile, `${JSON.stringify(batch, null, 2)}\n`, 'utf8');
      console.log(
        `${record.pass ? 'PASS' : 'FAIL'}  ${caseId}  ${attempt}/${K}  ${record.decision || 'ERROR'}  ` +
          `tokens=${record.tokens.total ?? 'unknown'}  total_ms=${record.timing.total_ms ?? 'n/a'}  ` +
          `${record.pass ? '' : `categories=${record.mismatch_categories.join(',')}`}`
      );
    }
  }

  batch.finished_at = new Date().toISOString();
  batch.summary = {
    planned_attempts: CRITICAL_PASS_K_IDS.length * K,
    recorded_attempts: batch.attempts.length,
    passed_attempts: passed,
    failed_attempts: batch.attempts.length - passed,
    pass_pow_k_cases: CRITICAL_PASS_K_IDS.filter((caseId) =>
      batch.attempts.filter((item) => item.case_id === caseId).every((item) => item.pass) &&
      batch.attempts.filter((item) => item.case_id === caseId).length === K
    ),
    pass_at_k_cases: CRITICAL_PASS_K_IDS.filter((caseId) =>
      batch.attempts.some((item) => item.case_id === caseId && item.pass)
    )
  };
  writeFileSync(attemptsFile, `${JSON.stringify(batch, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify(batch.summary, null, 2));
  if (passed !== CRITICAL_PASS_K_IDS.length * K) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});