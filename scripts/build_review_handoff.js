#!/usr/bin/env node
// Build a frozen audit_run_v1 hand-off + initial state.json from an Assurance Infiltrator run artifact.
// Usage:
//   node scripts/build_review_handoff.js --run <run.json> --out <dir> [--sample <filename>] [--sample-dir <dir>]
// Never calls a model or Sentry. Safe to re-run: output is deterministic for the same input.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adaptRunResult } from '../review-desk/lib/adapter.js';
import { buildInitialState } from '../review-desk/lib/decision.js';
import { evaluationBlock } from './link_eval_report.js';

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, '..');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      args[token.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

const args = parseArgs(process.argv.slice(2));
if (!args.run || !args.out) {
  console.error('Usage: node scripts/build_review_handoff.js --run <run.json> --out <dir> [--sample <filename>] [--sample-dir <dir>]');
  process.exit(2);
}

const runPath = resolve(projectRoot, args.run);
const outDir = resolve(projectRoot, args.out);
const raw = JSON.parse(readFileSync(runPath, 'utf8'));
const auditRun = adaptRunResult(raw);

// P5 -> P4 link: attach the frozen evaluation report summary when it is available.
// The default keeps existing hand-off commands working and preserves run_id / review token.
const evalReportPath = resolve(projectRoot, args['eval-report'] || 'artifacts/evaluation/eval_report_v1.json');
if (existsSync(evalReportPath)) {
  const report = JSON.parse(readFileSync(evalReportPath, 'utf8'));
  auditRun.evaluation = evaluationBlock(report);
} else if (args['eval-report']) {
  console.error(`Eval report not found: ${evalReportPath}`);
  process.exit(2);
}

const state = buildInitialState(auditRun, { now: new Date().toISOString() });

writeJson(join(outDir, 'audit_run.json'), auditRun);
writeJson(join(outDir, 'state.json'), state);

if (args.sample) {
  const sampleDir = resolve(projectRoot, args['sample-dir'] || 'review-desk/sample');
  writeJson(join(sampleDir, args.sample), auditRun);
  const stateName = args.sample.replace(/\.json$/i, '') + '.state.json';
  writeJson(join(sampleDir, stateName), state);
}

const first = auditRun.cases[0];
console.log(
  JSON.stringify(
    {
      ok: true,
      run_id: auditRun.run_id,
      case_id: first.case_id,
      mode: auditRun.mode,
      verdict: first.verdict,
      human_review_required: first.human_review_required,
      review_status: auditRun.review.status,
      shared_highlights: first.relationships.shared_highlights.length,
      out_dir: outDir,
    },
    null,
    2
  )
);