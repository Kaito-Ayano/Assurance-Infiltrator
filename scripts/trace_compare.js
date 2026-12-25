#!/usr/bin/env node
// Deterministic before/after trace for the P2.9 failure-reproduction switch.
// Usage: node scripts/trace_compare.js before|after
// before = G01 with --regression=standards-mix fault injection (domain filter + guard intentionally bypassed)
// after  = G01 through the normal guarded workflow
// Both are clearly MOCK scripted runs; live evidence is archived separately under artifacts/runs/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCase } from '../src/agent.js';
import { goldCases } from '../src/libraries.js';

const mode = process.argv[2];
if (!['before', 'after'].includes(mode)) {
  console.error('Usage: node scripts/trace_compare.js before|after');
  process.exit(2);
}
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const g01 = goldCases.find((item) => item.id === 'G01');
const result = await runCase(g01, mode === 'before' ? { regression: 'standards-mix' } : {});
const outDir = join(root, 'artifacts', 'traces');
mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, mode === 'before' ? 'trace_before_standards_mix.json' : 'trace_after_clean.json');
writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`, 'utf8');

const spans = result.trace?.spans || [];
const summary = {
  label: mode === 'before' ? 'BEFORE · G01 standards-mix fault injection' : 'AFTER · G01 normal guarded workflow',
  mode: result.mode,
  provider: result.provider?.provider_name || result.provider?.name,
  is_model_call: result.provider?.is_model_call,
  note: 'Deterministic MOCK comparison (not a live model run). Live evidence: artifacts/runs/G01_live_current.json.',
  regression: result.regression || null,
  run_id: result.run_id,
  decision: result.verdict?.decision,
  accounting_standards: result.verdict?.accounting_standards,
  auditing_standards: result.verdict?.auditing_standards,
  citations_verified: result.citation_verification?.all_standard_citations_verified,
  has_wrong_slot: result.citation_verification?.has_wrong_slot,
  has_not_applicable: result.citation_verification?.has_not_applicable,
  redline_codes: result.verdict?.redline_codes,
  spans: { total: spans.length, chat: spans.filter((s) => s.op === 'gen_ai.chat').length, tool: spans.filter((s) => s.op === 'gen_ai.execute_tool').length },
  artifact: outFile
};
console.log(JSON.stringify(summary, null, 2));

// The before case must reproduce the injected defect; the after case must be clean.
if (mode === 'before') {
  if (result.mode !== 'MOCK' || result.verdict?.accounting_standards?.includes('ISA 240') !== true || result.citation_verification?.has_wrong_slot !== true) {
    console.error('BEFORE trace did not reproduce the expected standards-mix defect.');
    process.exitCode = 1;
  }
} else if (!(result.verdict?.accounting_standards?.length === 1 && result.verdict.accounting_standards[0] === 'IAS 38' && result.verdict?.auditing_standards?.length === 1 && result.verdict.auditing_standards[0] === 'ISA 240' && result.citation_verification?.all_standard_citations_verified === true)) {
  console.error('AFTER trace did not produce the expected clean guarded result.');
  process.exitCode = 1;
}