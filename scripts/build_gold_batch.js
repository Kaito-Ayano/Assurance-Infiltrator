#!/usr/bin/env node
// Build a deterministic 12-case MOCK batch hand-off from the frozen gold run artifacts.
// It is clearly labelled as scripted/mock; it is never represented as a live model run.
// The single live G01 sample remains the live path. Output feeds ReviewDesk's queue demo.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adaptRunResult, reviewTokenFor } from '../review-desk/lib/adapter.js';
import { buildInitialState } from '../review-desk/lib/decision.js';
import { AUDIT_SCHEMA_VERSION, DECISION_OPTIONS, FOOTER_BOUNDARY, validateAuditRun } from '../review-desk/lib/schema.js';
import { computeVersions } from '../eval/version.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const runsDir = join(root, 'artifacts', 'runs');
const sampleDir = join(root, 'review-desk', 'sample');

const CASE_ORDER = ['G01', 'G02', 'G03', 'G04', 'G05', 'G06', 'A01', 'A02', 'A03', 'P01', 'P02', 'B01'];
const BATCH_RUN_ID = 'run_gold_batch_12_mock';
const BATCH_CREATED_AT = '2026-12-25T00:00:00.000Z';

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

const adapted = CASE_ORDER.map((caseId) => {
  const raw = JSON.parse(readFileSync(join(runsDir, `${caseId}.json`), 'utf8'));
  return adaptRunResult(raw, { codeVersion: computeVersions(root).code_version });
});
const cases = adapted.map((doc) => doc.cases[0]);
const first = adapted[0];
const createdAt = BATCH_CREATED_AT;

const doc = {
  schema_version: AUDIT_SCHEMA_VERSION,
  entry: 'Assurance Infiltrator',
  code_version: computeVersions(root).code_version,
  run_id: BATCH_RUN_ID,
  mode: 'mock',
  created_at: createdAt,
  batch_label: 'GOLD 12 · SCRIPTED MOCK · NOT LIVE',
  model: {
    provider: 'scripted',
    requested: 'none',
    responded: 'none',
    usage: { input_tokens: null, output_tokens: null, total_tokens: null, status: 'unknown', chat_calls: 0 },
  },
  sentry: {
    trace_id: null,
    environment: 'demo',
    release: 'assurance-infiltrator@0.2.0',
    telemetry: 'local_only',
    public_trace: true,
    hidden_cot_exposed: false,
    redaction_applied: true,
  },
  summary: {
    cases: cases.length,
    route: 'mixed',
    latency_ms: cases.reduce((sum, item) => sum + item.tool_calls.reduce((s, c) => s + (Number.isFinite(c.latency_ms) ? c.latency_ms : 0), 0), 0),
    tool_calls: cases.reduce((sum, item) => sum + item.tool_calls.length, 0),
    tool_errors: cases.reduce((sum, item) => sum + item.tool_calls.filter((c) => !c.ok).length, 0),
    cost_estimate: { status: 'not_reported', amount: null, currency: 'USD' },
  },
  review: {
    token: reviewTokenFor(BATCH_RUN_ID, cases[0].case_id, createdAt),
    required: true,
    required_role: 'audit_manager',
    status: 'paused_for_review',
    decision_options: [...DECISION_OPTIONS],
    boundary:
      'The agent may recommend and assemble evidence only. It cannot approve, pay or post. A human reviewer bound to the required role must decide.',
  },
  cases,
  boundary: FOOTER_BOUNDARY,
};

const validation = validateAuditRun(doc);
if (!validation.ok) {
  console.error(validation.errors.join('\n'));
  process.exit(1);
}

const state = buildInitialState(doc, { now: createdAt });
writeJson(join(sampleDir, 'audit_run_gold_batch.json'), doc);
writeJson(join(sampleDir, 'audit_run_gold_batch.state.json'), state);

console.log(
  JSON.stringify(
    {
      ok: true,
      run_id: doc.run_id,
      mode: doc.mode,
      cases: doc.cases.length,
      token: doc.review.token,
      first_case: first.cases[0].case_id,
      out: 'review-desk/sample/audit_run_gold_batch.json',
    },
    null,
    2
  )
);