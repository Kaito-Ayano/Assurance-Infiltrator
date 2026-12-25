#!/usr/bin/env node
// Link the frozen eval_report_v1 into audit_run_v1 snapshots (P5 -> P4 GovernanceBench evidence link).
// Adds a top-level `evaluation` block only; run_id, review token and decisions stay unchanged.
// Usage: node scripts/link_eval_report.js --run <audit_run.json>[,<audit_run.json>...] [--report <eval_report_v1.json>]

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

function parseArgs(argv) {
  const args = { run: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const value = argv[i + 1];
    i += 1;
    if (key === 'run') {
      for (const item of String(value || '').split(',')) {
        if (item.trim()) args.run.push(item.trim());
      }
    } else {
      args[key] = value;
    }
  }
  return args;
}

export function evaluationBlock(report, reportLabel = 'artifacts/evaluation/eval_report_v1.json') {
  if (report?.schema_version !== 'eval_report_v1') {
    throw new Error(`Expected eval_report_v1, got ${report?.schema_version || 'missing'}.`);
  }
  return {
    schema_version: report.schema_version,
    report_id: report.report_id,
    generated_at: report.generated_at,
    overall_pass: report.all_conditions_met === true,
    code_version: report.code_version,
    evaluator_version: report.evaluator_version,
    dataset_version: report.dataset_version,
    report_path: reportLabel,
    conditions_met: Array.isArray(report.conditions) ? report.conditions.filter((item) => item.met === true).length : 0,
    conditions_total: Array.isArray(report.conditions) ? report.conditions.length : 0,
    pass_k: report.pass_k?.summary
      ? {
          k: report.pass_k.k,
          critical_cases: report.pass_k.critical_cases || [],
          planned_attempts: report.pass_k.summary.planned_attempts,
          recorded_attempts: report.pass_k.summary.recorded_attempts,
          passed_attempts: report.pass_k.summary.passed_attempts,
          failed_attempts: report.pass_k.summary.failed_attempts,
          pass_at_k_cases: report.pass_k.summary.pass_at_k_cases,
          pass_pow_k_cases: report.pass_k.summary.pass_pow_k_cases,
          pass_at_k_all_cases: report.pass_k.summary.pass_at_k_all_cases === true,
          pass_pow_k_all_cases: report.pass_k.summary.pass_pow_k_all_cases === true
        }
      : null,
    failure_categories: report.failure_categories || {}
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (args.run.length === 0) {
    console.error('Usage: node scripts/link_eval_report.js --run <audit_run.json>[,...] [--report <eval_report_v1.json>]');
    process.exit(2);
  }
  const reportPath = resolve(root, args.report || 'artifacts/evaluation/eval_report_v1.json');
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const block = evaluationBlock(report);
  const updated = [];
  for (const runArg of args.run) {
    const runPath = resolve(root, runArg);
    if (!existsSync(runPath)) throw new Error(`Audit run not found: ${runPath}`);
    const run = JSON.parse(readFileSync(runPath, 'utf8'));
    if (run.schema_version !== 'audit_run_v1') throw new Error(`${runArg} is not an audit_run_v1 snapshot.`);
    run.evaluation = block;
    writeFileSync(runPath, `${JSON.stringify(run, null, 2)}\n`, 'utf8');
    updated.push({ run: runArg, run_id: run.run_id, evaluation_report_id: block.report_id });
  }
  console.log(JSON.stringify({ ok: true, report_id: block.report_id, overall_pass: block.overall_pass, updated }, null, 2));
}