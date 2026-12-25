// GovernanceBench — 12-item, metric-threshold risk register.
// Course grounding (Xiaozhe Agent Course, Foundations 33; Story lessons 37, 45, 46):
// - The register covers traceability, grounding, human oversight, evaluation, cost visibility and feedback.
// - Status is computed from imported run + decision metrics; no manual status toggles.
// - SR 11-7 / BCBS 239 / EU AI Act Art.13 are retained only as AI governance references,
//   explicitly NOT as audit standards or audit opinions.

import { GOVERNANCE_REFERENCE_NOTE } from './import.js';

export const RISK_REFERENCE_NOTE = GOVERNANCE_REFERENCE_NOTE;

function pct(value) {
  return `${Math.round((Number.isFinite(value) ? value : 0) * 100)}%`;
}

function seconds(ms) {
  return `${(Math.max(0, Number.isFinite(ms) ? ms : 0) / 1000).toFixed(2)} s`;
}

function displayFor(def, value) {
  if (value === null || !Number.isFinite(value)) return '—';
  if (def.unit === 'ms') return seconds(value);
  if (def.unit === 'ratio') return pct(value);
  return String(value);
}

function thresholdFor(def) {
  if (def.unit === 'ms') {
    return `≤ ${seconds(def.green)} / amber ≤ ${seconds(def.amber)}`;
  }
  if (def.unit === 'ratio') {
    return def.direction === 'higher'
      ? `≥ ${pct(def.green)} / amber ≥ ${pct(def.amber)}`
      : `≤ ${pct(def.green)} / amber ≤ ${pct(def.amber)}`;
  }
  return def.direction === 'higher'
    ? `≥ ${def.green} / amber ≥ ${def.amber}`
    : `≤ ${def.green} / amber ≤ ${def.amber}`;
}

function evaluateThreshold(def, value) {
  if (def.direction === 'higher') {
    if (value >= def.green) return 'GREEN';
    if (value >= def.amber) return 'AMBER';
    return 'RED';
  }
  if (value <= def.green) return 'GREEN';
  if (value <= def.amber) return 'AMBER';
  return 'RED';
}

function toneFor(status) {
  if (status === 'GREEN') return 'green';
  if (status === 'RED') return 'red';
  return 'amber';
}

const RISK_DEFS = [
  {
    id: 'R01',
    title: 'Trace lineage missing',
    detail: 'Runs without a public Sentry trace cannot be reconciled to tool calls and human decisions.',
    metric: 'trace_coverage',
    unit: 'ratio',
    direction: 'higher',
    green: 0.95,
    amber: 0.7,
    scope: 'run',
    action: 'Require a public Sentry trace_id on every run before scaling the workflow.',
    reference: 'AI governance reference: SR 11-7 model risk evidence (not an audit standard).',
  },
  {
    id: 'R02',
    title: 'Citation verification failure',
    detail: 'Unsupported, wrong-slot or missing citations weaken the evidence basis.',
    metric: 'citation_failure_rate',
    unit: 'ratio',
    direction: 'lower',
    green: 0,
    amber: 0.1,
    scope: 'case',
    action: 'Route failed citations to human review and fix domain/slot verification.',
    reference: 'AI governance reference: BCBS 239 data lineage; EU AI Act Art.13 transparency (not audit standards).',
  },
  {
    id: 'R03',
    title: 'Tool execution errors',
    detail: 'Tool failures can hide missing facts or create silent degraded paths.',
    metric: 'tool_error_rate',
    unit: 'ratio',
    direction: 'lower',
    green: 0,
    amber: 0.1,
    scope: 'tool',
    action: 'Retry transient errors only; open an incident when tool errors persist.',
    reference: 'AI governance reference: SR 11-7 model risk operations (not an audit standard).',
  },
  {
    id: 'R04',
    title: 'Human review gate open',
    detail: 'Human-review-required cases without a bound decision stay outside the audit trail.',
    metric: 'hitl_coverage',
    unit: 'ratio',
    direction: 'higher',
    green: 0.95,
    amber: 0.75,
    scope: 'case',
    action: 'Close pending decisions in 02 REVIEW before scaling automation.',
    reference: 'AI governance reference: SR 11-7 human oversight evidence (not an audit standard).',
  },
  {
    id: 'R05',
    title: 'Human override pressure',
    detail: 'A high reject rate means the agent recommendation frequently misses the human view.',
    metric: 'override_rate',
    unit: 'ratio',
    direction: 'lower',
    green: 0.15,
    amber: 0.35,
    scope: 'decision',
    action: 'Review rejected recommendations and fix the underlying rule, prompt or evidence gap.',
    reference: 'AI governance reference: SR 11-7 ongoing model validation (not an audit standard).',
  },
  {
    id: 'R06',
    title: 'Evidence request pressure',
    detail: 'Frequent evidence requests mean the first evidence packet is incomplete.',
    metric: 'evidence_request_rate',
    unit: 'ratio',
    direction: 'lower',
    green: 0.2,
    amber: 0.4,
    scope: 'decision',
    action: 'Collect requested documents upstream or add an evidence check before review.',
    reference: 'AI governance reference: BCBS 239 data completeness (not an audit standard).',
  },
  {
    id: 'R07',
    title: 'Auto-pass concentration',
    detail: 'A high auto-pass suggestion rate reduces human sampling unless it is calibrated.',
    metric: 'auto_pass_rate',
    unit: 'ratio',
    direction: 'lower',
    green: 0.25,
    amber: 0.5,
    scope: 'case',
    action: 'Keep the human gate on red-line cases and sample auto-pass candidates.',
    reference: 'AI governance reference: SR 11-7 model risk appetite (not an audit standard).',
  },
  {
    id: 'R08',
    title: 'Latency tail risk',
    detail: 'Slow runs can push reviewers to bypass the workflow or time out.',
    metric: 'p95_latency_ms',
    unit: 'ms',
    direction: 'lower',
    green: 15000,
    amber: 30000,
    scope: 'latency',
    action: 'Profile slow traces and degrade to human review on timeout.',
    reference: 'AI governance reference: SR 11-7 operational resilience (not an audit standard).',
  },
  {
    id: 'R09',
    title: 'Cost reporting blind spot',
    detail: 'Without per-run cost visibility, token and route choices cannot be governed.',
    metric: 'cost_reporting_rate',
    unit: 'ratio',
    direction: 'higher',
    green: 0.95,
    amber: 0.5,
    scope: 'run',
    action: 'Report a finite per-run cost estimate or record not_reported explicitly in every run.',
    reference: 'AI governance reference: EU AI Act Art.13 transparency; internal cost discipline (not an audit standard).',
  },
  {
    id: 'R10',
    title: 'Evidence grounding gap',
    detail: 'Cases without a supported/partial basis and verified references are not safely grounded.',
    metric: 'grounding_coverage',
    unit: 'ratio',
    direction: 'higher',
    green: 0.95,
    amber: 0.75,
    scope: 'case',
    action: 'Fix missing references or route insufficient-basis cases to human review.',
    reference: 'AI governance reference: BCBS 239 data quality; EU AI Act Art.13 transparency (not audit standards).',
  },
  {
    id: 'R11',
    title: 'Evaluation evidence absent',
    detail: 'No linked fixed regression report means runtime checks alone cannot prove stability.',
    metric: 'evaluation_evidence_rate',
    unit: 'ratio',
    direction: 'higher',
    green: 1,
    amber: 0.5,
    scope: 'run',
    action: 'Produce and link eval_report_v1 with fixed cases and regression results before release.',
    reference: 'AI governance reference: SR 11-7 ongoing monitoring; EU AI Act Art.13 evaluation evidence (not audit standards).',
  },
  {
    id: 'R12',
    title: 'Feedback closure gap',
    detail: 'Rejections and evidence requests without notes never become reviewable regression candidates.',
    metric: 'feedback_note_coverage',
    unit: 'ratio',
    direction: 'higher',
    green: 0.9,
    amber: 0.5,
    scope: 'decision',
    action: 'Use promote_feedback.js to capture noted reject/request_evidence decisions as human-confirmed candidates.',
    reference: 'AI governance reference: SR 11-7 model risk feedback; EU AI Act Art.13 record keeping (not audit standards).',
  },
];

function hasScopeData(scope, metrics) {
  if (!metrics) return false;
  if (scope === 'run') return metrics.runs > 0;
  if (scope === 'case') return metrics.cases > 0;
  if (scope === 'tool') return metrics.runs > 0 && metrics.tool_calls > 0;
  if (scope === 'latency') return metrics.runs > 0 && metrics.latency_samples > 0;
  if (scope === 'decision') return metrics.decisions > 0;
  return metrics.runs > 0;
}

export function buildRiskRegister(metrics) {
  const safe = metrics || {};
  return RISK_DEFS.map((def) => {
    const rawValue = safe[def.metric];
    const hasData = hasScopeData(def.scope, safe);
    const numericValue = Number.isFinite(rawValue) ? rawValue : 0;
    if (!hasData) {
      return {
        id: def.id,
        title: def.title,
        detail: def.detail,
        metric: def.metric,
        value: null,
        display_value: '—',
        threshold_display: thresholdFor(def),
        threshold: { direction: def.direction, green: def.green, amber: def.amber, unit: def.unit },
        status: 'NO DATA',
        tone: 'amber',
        status_reason: 'No observations in the imported dataset for this control yet.',
        action: def.action,
        reference: def.reference,
      };
    }
    const status = evaluateThreshold(def, numericValue);
    const directionText = def.direction === 'higher' ? 'meets minimum' : 'within limit';
    return {
      id: def.id,
      title: def.title,
      detail: def.detail,
      metric: def.metric,
      value: numericValue,
      display_value: displayFor(def, numericValue),
      threshold_display: thresholdFor(def),
      threshold: { direction: def.direction, green: def.green, amber: def.amber, unit: def.unit },
      status,
      tone: toneFor(status),
      status_reason: `${def.metric} = ${displayFor(def, numericValue)} ${directionText} (${thresholdFor(def)}).`,
      action: def.action,
      reference: def.reference,
    };
  });
}

export function summarizeRiskRegister(register) {
  const counts = { GREEN: 0, AMBER: 0, RED: 0, 'NO DATA': 0 };
  for (const item of Array.isArray(register) ? register : []) {
    if (Object.prototype.hasOwnProperty.call(counts, item.status)) counts[item.status] += 1;
  }
  return counts;
}