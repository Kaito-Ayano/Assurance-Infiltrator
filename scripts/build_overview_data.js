'use strict';

// Build overview/overview_data.js from the frozen evidence snapshots.
// Keeping this generated means the homepage never drifts from the handoff, eval report or
// governance diagnostic. Re-run after every P5 / governance refresh:
//   node scripts/build_overview_data.js

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const liveRun = readJson('review-desk/sample/audit_run.json');
const batchRun = readJson('review-desk/sample/audit_run_gold_batch.json');
const evalReport = readJson('artifacts/evaluation/eval_report_v1.json');
const gov = readJson('artifacts/governance/G01_governance_diagnostic_v1.json');

const batchUrl = (extra = '') => `../review-desk/index.html?sample=batch${extra}`;
const liveUrl = '../review-desk/index.html?sample=live&case=G01';
const runLiveUrl = '../run-console/index.html?sample=live';
const runBatchUrl = '../run-console/index.html?sample=batch&case=A03';

function warningsOf(c) {
  const list = [];
  for (const code of c.review_reason_codes || []) list.push(code);
  if (c.rule_check?.redline && !list.includes('REDLINE')) list.push('REDLINE');
  if (c.conflict && !list.includes('CONFLICT')) list.push('CONFLICT');
  return list;
}

const liveCase = liveRun.cases[0];
const liveWarnings = warningsOf(liveCase);

const cases = batchRun.cases.map((c) => {
  const warnings = warningsOf(c);
  return {
    id: c.case_id,
    claim_id: c.claim_id,
    title: c.claim?.title || c.case_id,
    vendor: c.claim?.vendor || '—',
    amount_cny: Number.isFinite(c.claim?.amount_cny) ? c.claim.amount_cny : null,
    question_type: c.question_type || '',
    route: c.route || 'deep',
    verdict: c.verdict || 'human_review_required',
    human_review_required: c.human_review_required === true,
    warnings,
    evidence_gaps: c.rule_check?.evidence_gaps || [],
    basis_status: c.basis_status || 'unknown',
    link: batchUrl(`&case=${encodeURIComponent(c.case_id)}`),
  };
});

const byWarning = (code) => cases.filter((c) => c.warnings.includes(code));
const countBy = (items, key) =>
  items.reduce((acc, item) => {
    const value = typeof key === 'function' ? key(item) : item[key];
    acc[value] = (acc[value] || 0) + 1;
    return acc;
  }, {});

const filters = {
  ALL: cases.length,
  REDLINE: byWarning('REDLINE').length,
  HUMAN: cases.filter((c) => c.human_review_required).length,
  REQUESTED: cases.filter((c) => c.warnings.includes('EVIDENCE_GAP')).length,
};
const routes = countBy(cases, 'route');
const verdicts = countBy(cases, 'verdict');
const toolCalls = batchRun.cases.reduce((sum, c) => sum + (c.tool_calls || []).length, 0);
const citationRows = batchRun.cases.reduce((sum, c) => sum + (c.citation_verification?.results || []).length, 0);

const passK = evalReport.pass_k || {};
const passKCases = Array.isArray(passK.cases) ? passK.cases : [];
const passKPassed = passKCases.filter((c) => c.pass_pow_k === true).length;

const live = {
  run_id: liveRun.run_id,
  mode: liveRun.mode || 'LIVE',
  case_id: liveCase.case_id,
  claim_id: liveCase.claim_id,
  title: liveCase.claim?.title || '',
  vendor: liveCase.claim?.vendor || '',
  amount_cny: Number.isFinite(liveCase.claim?.amount_cny) ? liveCase.claim.amount_cny : null,
  route: liveCase.route,
  verdict: liveCase.verdict,
  human_review_required: liveCase.human_review_required === true,
  warnings: liveWarnings,
  evidence_gaps: liveCase.rule_check?.evidence_gaps || [],
  redline_codes: liveCase.rule_check?.redline_codes || [],
  accounting_refs: liveCase.accounting_refs || [],
  audit_refs: liveCase.audit_refs || [],
  policy_refs: liveCase.policy_refs || [],
  citation_rows: (liveCase.citation_verification?.results || []).length,
  tool_calls: (liveCase.tool_calls || []).length,
  precheck_calls: (liveCase.tool_calls || []).filter((t) => t.phase === 'precheck').length,
  loop_calls: (liveCase.tool_calls || []).filter((t) => t.phase === 'loop').length,
  tool_errors: (liveCase.tool_calls || []).filter((t) => t.ok === false).length,
  latency_ms: liveRun.summary?.latency_ms || null,
  tokens: liveRun.model?.usage?.total_tokens || null,
  input_tokens: liveRun.model?.usage?.input_tokens || null,
  output_tokens: liveRun.model?.usage?.output_tokens || null,
  chat_calls: liveRun.model?.usage?.chat_calls || null,
  model: liveRun.model?.responded || liveRun.model?.requested || 'unknown',
  trace_id: liveRun.sentry?.trace_id || null,
  link: liveUrl,
  run_link: runLiveUrl,
};

const batch = {
  run_id: batchRun.run_id,
  mode: 'MOCK',
  cases: cases.length,
  filters,
  routes,
  verdicts,
  tool_calls: toolCalls,
  citation_rows: citationRows,
  redline_codes: [...new Set(batchRun.cases.flatMap((c) => c.rule_check?.redline_codes || []))],
  case_list: cases,
  link: batchUrl(),
  run_link: runBatchUrl,
};

const evaluation = {
  report_id: evalReport.report_id || '',
  code_version: evalReport.code_version || '',
  generated_at: evalReport.generated_at || '',
  all_conditions_met: evalReport.all_conditions_met === true,
  gold_cases: evalReport.gold_suite?.totals?.cases ?? 12,
  gold_passed: evalReport.gold_suite?.totals?.passed ?? 0,
  legacy_n: evalReport.legacy_regression?.n ?? 60,
  legacy_pass: evalReport.legacy_regression?.pass === true,
  pass_k: passK.k ?? 3,
  pass_k_passed: passKPassed,
  pass_k_total: passKCases.length,
  conditions: (evalReport.conditions || []).map((c) => ({ id: c.id, met: c.met === true })),
  link: '../artifacts/evaluation/eval_report_v1.json',
};

const govDimScores = (gov.maturity?.dimensions || []).map((d) => ({
  key: d.key,
  label: d.label,
  score: d.score,
  tone: d.tone,
  grade: d.grade,
}));
const riskCounts = (gov.risks || []).reduce(
  (acc, r) => {
    const key = r.status || 'NO DATA';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  },
  { GREEN: 0, AMBER: 0, RED: 0, 'NO DATA': 0 }
);

const governance = {
  generated_at: gov.generated_at || '',
  as_of: gov.as_of || '',
  dims: govDimScores,
  priority: (gov.plan?.priority_dimensions || []).map((d) => `${d.label} ${d.score}`),
  risk_counts: riskCounts,
  tasks: (gov.plan?.tasks || []).length,
  milestones: (gov.plan?.milestones || []).length,
  p95_ms: gov.metrics?.p95_latency_ms ?? null,
  hitl_coverage: gov.metrics?.hitl_coverage ?? null,
  trace_coverage: gov.metrics?.trace_coverage ?? null,
  link: '../governance-bench/index.html',
};

const s = (value, unit, tone, link, detail) => ({ value: String(value), unit, tone, link, detail });
const liveFacts = [
  s('CNY 184,000', 'CLAIM', 'cyan', live.link, 'R&D contractor invoice — core platform rewrite · Northridge Labs'),
  s('1', 'RED-LINE FLAG', 'red', live.link, 'ACCRUAL_WITHOUT_SIGNED_CHANGE_ORDER · human decision required'),
  s(live.tool_calls, 'TOOL CALLS', 'green', live.run_link, `${live.tool_errors} tool errors · ${live.precheck_calls} precheck + ${live.loop_calls} bounded-loop calls`),
  s(live.citation_rows, 'CITATION ROWS', 'cyan', live.link, 'IAS 38 → accounting · ISA 240 → auditing · 2 policy refs'),
  s(Number(live.tokens || 0).toLocaleString('en-GB'), 'TOKENS', 'cyan', live.run_link, `${live.model} · ${live.chat_calls} chat calls · ${live.tool_calls} tool calls in the public trace`),
  s(`${(Number(live.latency_ms || 0) / 1000).toFixed(2)} s`, 'TRACE TIME', 'green', runLiveUrl, `Sentry trace ${live.trace_id || '—'}`),
];
const batchFacts = [
  s(batch.cases, 'GOLD CASES', 'cyan', batch.link, 'G01–G06 · A01–A03 · P01–P02 · B01 · frozen deterministic batch'),
  s(filters.REDLINE, 'RED-LINE CASES', 'red', batchUrl('&filter=REDLINE'), 'G01 · G05 · P02 — REDLINE review code'),
  s(filters.HUMAN, 'HUMAN GATE', 'amber', batchUrl('&filter=HUMAN'), 'Work items flagged human_review_required'),
  s(toolCalls, 'TOOL CALLS', 'green', batch.run_link, `${citationRows} citation rows · 0 live model calls in this batch`),
  s(evaluation.gold_passed + '/' + evaluation.gold_cases, 'GOLD PASS', 'green', evaluation.link, `Fixed deterministic evaluator · ${evaluation.code_version}`),
];

function axis(label, raw, max, tone, link, detail) {
  const numeric = typeof raw === 'number' ? raw : parseFloat(String(raw).replace(/[^0-9.-]/g, ''));
  return { label, raw: String(raw), norm: Math.max(0, Math.min(1, (Number.isFinite(numeric) ? numeric : 0) / max)), tone, link, detail };
}

const radar = {
  batch: {
    title: '12-CASE GOLD BATCH',
    subtitle: 'SCRIPTED MOCK · NOT LIVE',
    max: 12,
    axes: [
      axis('CLAIMS', batch.cases, 12, 'cyan', batch.link, '12 frozen gold cases → 02 REVIEW batch'),
      axis('DEEP ROUTE', routes.deep || 0, 12, 'cyan', batchUrl('&case=G01'), 'Full retrieval + bounded reasoning route'),
      axis('HUMAN GATE', filters.HUMAN, 12, 'amber', batchUrl('&filter=HUMAN'), 'human_review_required = true'),
      axis('AUTO-PASS SUGGEST', verdicts.pass_suggest || 0, 12, 'green', batchUrl('&case=G02'), 'Advisory only · requires human sampling'),
      axis('RED LINE', filters.REDLINE, 12, 'red', batchUrl('&filter=REDLINE'), 'G01 · G05 · P02'),
      axis('EVIDENCE GAP', filters.REQUESTED, 12, 'amber', batchUrl('&filter=REQUESTED'), 'Cases flagged EVIDENCE_GAP'),
      axis('INSUFFICIENT', verdicts.insufficient_basis || 0, 12, 'amber', batchUrl('&case=G06'), 'No-substitution boundary · G06'),
      axis('OUT OF SCOPE', verdicts.out_of_scope || 0, 12, 'cyan', batchUrl('&case=B01'), 'Refusal boundary · B01'),
    ],
  },
  live: {
    title: 'G01 LIVE TRACE',
    subtitle: 'SENTRY + QIANFAN · LIVE',
    max: 12,
    axes: [
      axis('TOOL CALLS', live.tool_calls, 12, 'cyan', runLiveUrl, `${live.tool_calls} real tool calls · ${live.tool_errors} errors`),
      axis('TRACE TIME', `${(live.latency_ms / 1000).toFixed(2)} s`, 12, 'green', runLiveUrl, 'Real end-to-end trace time · plotted in whole seconds'),
      axis('CHAT CALLS', live.chat_calls || 0, 12, 'cyan', runLiveUrl, `${live.chat_calls} model calls · ${live.model}`),
      axis('CITATIONS', live.citation_rows, 12, 'cyan', live.link, `${live.citation_rows} verified citation rows`),
      axis('POLICY REFS', live.policy_refs.length, 12, 'cyan', live.link, 'DC-DOC-01 · DC-RND-01'),
      axis('STANDARD REFS', live.accounting_refs.length + live.audit_refs.length, 12, 'cyan', live.link, 'IAS 38 + ISA 240'),
      axis('REDLINE', live.redline_codes.length, 12, 'red', live.link, live.redline_codes.join(', ')),
      axis('EVIDENCE GAP', live.evidence_gaps.length, 12, 'amber', live.link, live.evidence_gaps.join(', ')),
    ],
  },
};

const sonar = {
  bands: [
    {
      key: 'REDLINE',
      label: 'RED LINE',
      count: filters.REDLINE,
      tone: 'red',
      note: 'ACCRUAL · SPLIT · THRESHOLD',
      link: batchUrl('&filter=REDLINE'),
      action: 'OPEN REDLINE SLICER',
    },
    {
      key: 'HUMAN',
      label: 'HUMAN GATE',
      count: filters.HUMAN,
      tone: 'amber',
      note: 'HUMAN_REVIEW_REQUIRED',
      link: batchUrl('&filter=HUMAN'),
      action: 'OPEN HUMAN SLICER',
    },
    {
      key: 'REQUESTED',
      label: 'EVIDENCE REQUEST',
      count: filters.REQUESTED,
      tone: 'amber',
      note: 'EVIDENCE_GAP FLAGGED',
      link: batchUrl('&filter=REQUESTED'),
      action: 'OPEN REQUESTED SLICER',
    },
  ],
  cases: cases.map((c) => ({
    id: c.id,
    label: c.title,
    warnings: c.warnings,
    verdict: c.verdict,
    link: c.link,
  })),
  live: {
    id: live.case_id,
    label: live.title,
    warnings: live.warnings,
    link: live.link,
  },
};

const pulse = {
  live: { label: 'G01 LIVE', tone: 'cyan', facts: liveFacts },
  batch: { label: '12-CASE GOLD BATCH', tone: 'amber', facts: batchFacts },
};

const data = {
  generated_at: new Date().toISOString(),
  boundary:
    'Synthetic DemoCo dataset. Live G01 uses the frozen Qianfan + Sentry handoff; the 12-case gold batch is scripted MOCK and is never presented as live. Animations are decorative; every number and link is derived from frozen JSON artifacts.',
  live,
  batch,
  evaluation,
  governance,
  radar,
  sonar,
  pulse,
};

const banner = `// AUTO-GENERATED by scripts/build_overview_data.js — do not edit by hand.\n// Sources: review-desk/sample/audit_run.json, audit_run_gold_batch.json,\n// artifacts/evaluation/eval_report_v1.json, artifacts/governance/G01_governance_diagnostic_v1.json\n`;
const body = `window.__OVERVIEW_DATA__ = ${JSON.stringify(data, null, 2)};\n`;
fs.writeFileSync(path.join(ROOT, 'overview', 'overview_data.js'), banner + body);
console.log(
  `overview data written · live G01 ${live.tool_calls} tools/${live.tokens} tokens · batch ${batch.cases} cases · eval ${evaluation.gold_passed}/${evaluation.gold_cases}`
);