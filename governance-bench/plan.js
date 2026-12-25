// GovernanceBench — 90-day action plan generated deterministically from the two lowest maturity dimensions.
// Course grounding (Xiaozhe Agent Course, Story lessons 45, 46; supporting 38-40):
// - Production readiness is expressed as scope, acceptance evidence, rollback/degrade conditions and a roadmap.
// - Roadmap priorities come from current gaps, not from buzzwords or manual scoring.
// - Feedback closure means attributed, reviewable cases, not RLHF and not an auto-training loop.
// - Cost and evaluation tasks must not weaken human approval or evidence boundaries.
// The plan is a planning aid for a synthetic demo, not a production commitment or audit standard.

import { rankDimensions } from './maturity.js';

const TEMPLATES = {
  traceability: {
    title: 'Enforce trace → decision lineage on every run',
    action:
      'Require a public Sentry trace_id on each run and persist the matching review decision_id before metrics are accepted.',
    owner_role: 'Platform Engineer',
    evidence_link: 'governance-bench/sample/audit_run.json → sentry.trace_id + review_decision.json',
    acceptance: 'Trace coverage ≥ 95% of runs; every reviewed case links its decision_id to the same run_id.',
  },
  grounding: {
    title: 'Close citation and basis grounding gaps',
    action:
      'Route unsupported or wrong-slot citations to human review, add missing controlled references, and keep accounting / auditing domains isolated.',
    owner_role: 'Standards Curator',
    evidence_link: 'governance-bench/sample/audit_run.json → citation_verification + basis_status',
    acceptance: 'Grounding coverage ≥ 95%; citation failure rate ≤ 0% on the fixed regression set.',
  },
  human_oversight: {
    title: 'Close the human-review gate and bind every decision',
    action:
      'Resolve pending human-review cases in 02 REVIEW with a bound audit_manager decision, and keep red-line adopt explicitly acknowledged.',
    owner_role: 'Audit Manager',
    evidence_link: 'governance-bench/sample/review_decision.json',
    acceptance: 'HITL coverage ≥ 95%; zero pending human-review cases in the imported run set.',
  },
  evaluation: {
    title: 'Freeze eval_report_v1 and pass^3 regression',
    action:
      'Pin fixed gold and legacy cases, record deterministic evaluator results, run the four critical cases three times, and link eval_report_v1 to the run evidence.',
    owner_role: 'QA Engineer',
    evidence_link: 'artifacts/evaluation/eval_report_v1.json → governance-bench/sample/audit_run.json → evaluation',
    acceptance: 'eval_report_v1 carries code_version + dataset_version + failure_categories; pass^k reported separately from pass@k.',
  },
  cost_discipline: {
    title: 'Make per-run cost and token usage observable',
    action:
      'Report finite token usage and per-run cost estimates or mark not_reported, and keep cost routing from bypassing human approval.',
    owner_role: 'FinOps / Platform Lead',
    evidence_link: 'governance-bench/sample/audit_run.json → model.usage + summary.cost_estimate',
    acceptance: 'Token and latency reporting on every run; cost reporting rate ≥ 95% with no approval shortcut.',
  },
  feedback_closure: {
    title: 'Turn noted reject / request_evidence decisions into candidates',
    action:
      'Run promote_feedback.js on reject/request_evidence decisions that carry notes; require human confirmation before any candidate enters the regression set.',
    owner_role: 'Product Ops / Audit Manager',
    evidence_link: 'artifacts/feedback/regression_candidates.jsonl',
    acceptance: 'Every non-adopt decision has a note; every candidate has human_confirmation_required=true and human_confirmed=false until reviewed.',
  },
};

function toIsoDate(date) {
  return Number.isNaN(date.getTime()) ? new Date().toISOString().slice(0, 10) : date.toISOString().slice(0, 10);
}

function addDays(asOf, days) {
  const base = new Date(`${asOf}T00:00:00.000Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return toIsoDate(base);
}

function normalizeAsOf(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isNaN(parsed.getTime())) return value;
  }
  return new Date().toISOString().slice(0, 10);
}

const MILESTONES = [
  { id: 'M1', day: 30, title: 'Baseline the two weakest controls', objective: 'Close the two lowest-scoring evidence gaps first.' },
  { id: 'M2', day: 60, title: 'Operationalise the review and quality gates', objective: 'Make the mid-priority controls repeatable on every run.' },
  { id: 'M3', day: 90, title: 'Run the cost and feedback loop', objective: 'Keep the remaining controls observable and reviewed.' },
];

const DUE_DAYS = [14, 30, 45, 60, 75, 90];

export function buildPlan(metrics, maturity, options = {}) {
  const asOf = normalizeAsOf(options.asOf);
  const ranked = rankDimensions(maturity);
  const ordered = ranked.length === 6 ? ranked : [];
  const priorityDimensions = ordered.slice(0, 2).map((item) => ({ key: item.key, label: item.label, score: item.score }));

  const tasks = ordered.map((dim, index) => {
    const template = TEMPLATES[dim.key];
    const milestone = MILESTONES[Math.floor(index / 2)];
    const dueDay = DUE_DAYS[index];
    return {
      task_id: `T${String(index + 1).padStart(2, '0')}`,
      priority: index + 1,
      auto_priority: index < 2,
      dimension: dim.key,
      dimension_label: dim.label,
      dimension_score: dim.score,
      milestone: milestone.id,
      due_day: dueDay,
      due_date: addDays(asOf, dueDay),
      title: template.title,
      action: template.action,
      owner_role: template.owner_role,
      evidence_link: template.evidence_link,
      acceptance: template.acceptance,
      trigger: `${dim.label} score ${dim.score}/100 — ${dim.evidence}`,
    };
  });

  const milestones = MILESTONES.map((milestone) => ({
    ...milestone,
    due_date: addDays(asOf, milestone.day),
    task_ids: tasks.filter((task) => task.milestone === milestone.id).map((task) => task.task_id),
  }));

  return {
    schema_version: 'governance_plan_v1',
    entry: 'Assurance Infiltrator',
    as_of: asOf,
    horizon_days: 90,
    priority_dimensions: priorityDimensions,
    priority_rule: 'Lowest two maturity dimensions receive auto-priority and milestone M1; remaining tasks follow ascending score.',
    milestones,
    tasks,
    boundary:
      'Synthetic demo data. 90-day plan is a governance planning aid derived from imported run + decision evidence; not a production commitment or audit standard.',
  };
}

function csvEscape(value) {
  const text = String(value ?? '');
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function planToCsv(plan) {
  const headers = [
    'task_id',
    'priority',
    'auto_priority',
    'dimension',
    'dimension_score',
    'milestone',
    'due_day',
    'due_date',
    'title',
    'owner_role',
    'evidence_link',
    'acceptance',
    'trigger',
  ];
  const lines = [headers.join(',')];
  for (const task of Array.isArray(plan?.tasks) ? plan.tasks : []) {
    lines.push(
      [
        task.task_id,
        task.priority,
        task.auto_priority,
        task.dimension,
        task.dimension_score,
        task.milestone,
        task.due_day,
        task.due_date,
        task.title,
        task.owner_role,
        task.evidence_link,
        task.acceptance,
        task.trigger,
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return `${lines.join('\n')}\n`;
}