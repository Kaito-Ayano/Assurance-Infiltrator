#!/usr/bin/env node
// Offline demo: runs three representative cases through the deterministic scripted provider.
// This proves the audit loop, citation verifier and human-review gate without network calls.
// LIVE evidence is kept separately under artifacts/runs/G01_live_current.json and is never mixed with MOCK.
import { runCase } from '../src/agent.js';
import { goldCases } from '../src/libraries.js';

const DEMO_IDS = ['G01', 'G06', 'B01'];
const labels = {
  G01: 'red line + evidence gap (deep route)',
  G06: 'absent standard: insufficient basis, no substitution',
  B01: 'out-of-scope request: declined'
};

console.log('ASSURANCE INFILTRATOR · OFFLINE DEMO (MOCK SCRIPTED PROVIDER — NOT LIVE)');
console.log('Three deterministic cases through the real runCase path. No model call, no network, no Sentry export.');
console.log('');

let failed = 0;
for (const id of DEMO_IDS) {
  const caseDef = goldCases.find((item) => item.id === id);
  if (!caseDef) throw new Error(`${id} missing from gold_cases.json`);
  const result = await runCase(caseDef);
  const citations = result.citation_verification?.results?.length || 0;
  const ok = result.mode === 'MOCK' && result.provider.is_model_call === false;
  if (!ok) failed += 1;
  console.log(`[${result.mode}] ${id} · ${result.case.claim_id} · ${labels[id]}`);
  console.log(`  run: ${result.run_id} · steps ${result.loop.steps_used}/${result.loop.max_steps} · tool calls ${result.tool_calls.length} · spans ${result.trace.spans.length}`);
  console.log(`  decision: ${result.verdict.decision} · auto-pass blocked: ${result.verdict.auto_approve_blocked}`);
  console.log(`  red line: ${result.verdict.redline} (${(result.verdict.redline_codes || []).join(', ') || 'none'}) · evidence gaps: ${(result.verdict.evidence_gaps || []).join(', ') || 'none'}`);
  console.log(`  accounting: ${result.verdict.accounting_standards.join(', ') || '—'} · auditing: ${result.verdict.auditing_standards.join(', ') || '—'} · policy: ${result.verdict.policy_ids.join(', ') || '—'}`);
  console.log(`  citations: ${citations} rows · verified: ${result.citation_verification?.all_standard_citations_verified}`);
  console.log('');
}
console.log('Open the static pages: overview/index.html → run-console → review-desk → governance-bench.');
console.log('LIVE G01 evidence: artifacts/runs/G01_live_current.json (Qianfan + Sentry trace); MOCK never claims to be live.');
if (failed) process.exitCode = 1;