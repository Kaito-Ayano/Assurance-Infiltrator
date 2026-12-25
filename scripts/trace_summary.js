#!/usr/bin/env node
// Print a concise, read-only summary of a frozen run artifact for before/after trace comparison.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const fileArg = process.argv[2];
if (!fileArg) {
  console.error('Usage: node scripts/trace_summary.js <run.json>');
  process.exit(2);
}
const file = resolve(process.cwd(), fileArg);
const run = JSON.parse(readFileSync(file, 'utf8'));
const spans = run.trace?.spans || [];
const chatSpans = spans.filter((span) => span.op === 'gen_ai.chat');
const toolSpans = spans.filter((span) => span.op === 'gen_ai.execute_tool');
const usage = run.provider?.chat_usage || [];
const tokens = usage.reduce((sum, row) => sum + (Number.isFinite(row.total_tokens) ? row.total_tokens : 0), 0);
const sentry = run.trace?.sentry || {};
const output = {
  artifact: fileArg,
  run_id: run.run_id || null,
  created_at: run.created_at || null,
  mode: run.mode || null,
  provider: run.provider?.provider_name || run.provider?.name || null,
  model: run.provider?.model || null,
  steps_used: run.loop?.steps_used ?? null,
  final_content_present: Boolean(run.loop?.final_content),
  chat_calls: usage.length,
  tool_calls: (run.tool_calls || []).length,
  spans: { total: spans.length, chat: chatSpans.length, tool: toolSpans.length },
  tokens_total: tokens,
  verdict: run.verdict?.decision || null,
  auto_approve_blocked: run.verdict?.auto_approve_blocked ?? null,
  citations_verified: run.citation_verification?.all_standard_citations_verified ?? null,
  sentry_trace_id: sentry.trace_id || null,
  sentry_flush_ok: sentry.flush_ok === true,
  sentry_spans_finished: sentry.spans_finished ?? null
};
console.log(JSON.stringify(output, null, 2));