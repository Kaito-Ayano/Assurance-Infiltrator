// GovernanceBench — evidence-driven six-dimension maturity scoring.
// Course grounding (Xiaozhe Agent Course, Foundations 33; Story lessons 37, 45, 46; supporting 38-40):
// - A governance view needs trace, evaluation, human approval and acceptance evidence, not a vibe score.
// - Trace handles one run; Metrics look at trends (story 37).
// - Evaluation requires fixed regression evidence (story 38); feedback must be attributable (story 39);
//   cost discipline is path-aware and must not skip approval (story 40).
// Scores are deterministic functions of imported metrics. There are no manual sliders and no hidden CoT.
// The exact weights below are this project's rubric, not a claim that the course dictates these numbers.
// A case-breadth factor (12-case reference from the plan's P5.1 target) prevents a one-case demo from
// looking like a mature assurance programme.

const BREADTH_TARGET_CASES = 12;

export const DIMENSION_META = Object.freeze([
  { key: 'traceability', label: 'TRACEABILITY' },
  { key: 'grounding', label: 'GROUNDING' },
  { key: 'human_oversight', label: 'HUMAN OVERSIGHT' },
  { key: 'evaluation', label: 'EVALUATION' },
  { key: 'cost_discipline', label: 'COST DISCIPLINE' },
  { key: 'feedback_closure', label: 'FEEDBACK CLOSURE' },
]);

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function pct(value) {
  return `${Math.round((Number.isFinite(value) ? value : 0) * 100)}%`;
}

function gradeFor(score) {
  if (score >= 70) return { grade: 'CONTROLLED', tone: 'green' };
  if (score >= 40) return { grade: 'DEVELOPING', tone: 'amber' };
  return { grade: 'NASCENT', tone: 'red' };
}

export function breadthFactorFor(cases) {
  if (!Number.isFinite(cases) || cases <= 0) return 0;
  return 0.4 + 0.6 * Math.min(1, cases / BREADTH_TARGET_CASES);
}

export function buildMaturity(metrics) {
  const safe = metrics || {};
  const cases = Number.isFinite(safe.cases) ? safe.cases : 0;
  const runs = Number.isFinite(safe.runs) ? safe.runs : 0;
  const breadth = breadthFactorFor(cases);

  const dimensions = [];
  const add = (key, label, rawScore, formula, evidence, extra = {}) => {
    const boundedRaw = clamp(rawScore, 0, 100);
    const score = cases > 0 ? Math.round(clamp(boundedRaw * breadth, 0, 100)) : 0;
    const grade = gradeFor(score);
    dimensions.push({
      key,
      label,
      score,
      raw_score: Math.round(boundedRaw),
      breadth_factor: Number(breadth.toFixed(3)),
      grade: grade.grade,
      tone: grade.tone,
      formula,
      evidence,
      ...extra,
    });
  };

  // 1) Traceability — trace attached per run + a bound human decision per case.
  const traceRaw =
    cases > 0 || runs > 0
      ? 100 * (0.7 * (safe.trace_coverage || 0) + 0.3 * (safe.reviewed_case_rate || 0))
      : 0;
  add(
    'traceability',
    'TRACEABILITY',
    traceRaw,
    '100 × (0.70 × trace_coverage + 0.30 × reviewed_case_rate), then × case breadth',
    `Sentry trace attached to ${safe.trace_runs || 0}/${runs} runs; bound review decisions on ${safe.reviewed_cases || 0}/${cases} cases.`
  );

  // 2) Grounding — grounded basis + verified standard citations.
  const groundingRaw =
    cases > 0
      ? 100 * (0.8 * (safe.grounding_coverage || 0) + 0.2 * (1 - (safe.citation_failure_rate || 0)))
      : 0;
  add(
    'grounding',
    'GROUNDING',
    groundingRaw,
    '100 × (0.80 × grounding_coverage + 0.20 × (1 − citation_failure_rate)), then × case breadth',
    `${safe.grounded_cases || 0}/${cases} cases have supported/partial basis with verified citations; citation failure rate ${pct(safe.citation_failure_rate)}.`
  );

  // 3) Human oversight — bound review decisions for every human-review case.
  const humanRaw =
    (safe.human_review_cases || 0) > 0
      ? 100 * (safe.hitl_coverage || 0)
      : cases > 0
        ? 50 * (safe.reviewed_case_rate || 0)
        : 0;
  add(
    'human_oversight',
    'HUMAN OVERSIGHT',
    humanRaw,
    'human-review cases: 100 × hitl_coverage; no human-review case: 50 × reviewed_case_rate; then × case breadth',
    `${safe.human_review_cases_covered || 0}/${safe.human_review_cases || 0} human-review cases carry a bound decision; ${safe.pending_human_review_cases || 0} pending.`
  );

  // 4) Evaluation — runtime quality checks + linked fixed eval report; capped at 55 without eval evidence.
  const evaluationPresent = safe.evaluation_evidence_rate || 0;
  const evaluationBase =
    cases > 0 || runs > 0
      ? 100 *
        (0.5 * (1 - (safe.citation_failure_rate || 0)) +
          0.3 * (1 - (safe.tool_error_rate || 0)) +
          0.2 * evaluationPresent)
      : 0;
  const evaluationCapped = evaluationPresent < 1 ? Math.min(evaluationBase, 55) : evaluationBase;
  add(
    'evaluation',
    'EVALUATION',
    evaluationCapped,
    '100 × (0.50 × citation pass + 0.30 × tool pass + 0.20 × evaluation_evidence_rate); capped at 55 until every run links eval_report_v1; then × case breadth',
    `Runtime checks: citation failure ${pct(safe.citation_failure_rate)}, tool error ${pct(safe.tool_error_rate)}; linked eval_report_v1 on ${safe.evaluation_runs || 0}/${runs} runs${evaluationPresent < 1 ? ' (cap 55 applies)' : ''}.`
  );

  // 5) Cost discipline — token, latency and per-run cost visibility.
  const tokenKnownRate = safe.runs > 0 ? (safe.known_token_runs || 0) / safe.runs : 0;
  const latencyKnownRate = safe.runs > 0 ? (safe.latency_samples || 0) / safe.runs : 0;
  const costRaw =
    runs > 0
      ? 100 *
        (0.35 * tokenKnownRate + 0.25 * latencyKnownRate + 0.4 * (safe.cost_reporting_rate || 0))
      : 0;
  add(
    'cost_discipline',
    'COST DISCIPLINE',
    costRaw,
    '100 × (0.35 × token reporting + 0.25 × latency reporting + 0.40 × cost_reporting_rate), then × case breadth',
    `Tokens known on ${safe.known_token_runs || 0}/${runs} runs; latency known on ${safe.latency_samples || 0}/${runs}; per-run cost reported on ${safe.cost_estimate?.known_runs || 0}/${runs} (${safe.cost_estimate?.status || 'not_reported'}).`
  );

  // 6) Feedback closure — review decisions captured + non-adopt notes usable as feedback candidates.
  const feedbackRaw =
    (safe.decisions || 0) > 0
      ? 100 * (0.5 * (safe.hitl_coverage || 0) + 0.5 * (safe.feedback_note_coverage || 0))
      : 0;
  add(
    'feedback_closure',
    'FEEDBACK CLOSURE',
    feedbackRaw,
    '100 × (0.50 × hitl_coverage + 0.50 × feedback_note_coverage), then × case breadth',
    `${safe.decisions || 0} decisions; ${safe.non_adopt_decisions || 0} reject/request_evidence, ${safe.non_adopt_with_note || 0} with notes usable for feedback candidates.`
  );

  const ranked = [...dimensions].sort((a, b) => a.score - b.score || DIMENSION_META.findIndex((m) => m.key === a.key) - DIMENSION_META.findIndex((m) => m.key === b.key));
  return {
    breadth_target_cases: BREADTH_TARGET_CASES,
    breadth_factor: Number(breadth.toFixed(3)),
    dimensions,
    lowest_two: ranked.slice(0, 2).map((item) => ({ key: item.key, label: item.label, score: item.score })),
    boundary:
      'Rule-based maturity rubric for this project; not a certified model-risk score or audit opinion. Case breadth uses 12 as a planning reference.',
  };
}

export function rankDimensions(maturity) {
  const dims = Array.isArray(maturity?.dimensions) ? maturity.dimensions : [];
  return [...dims].sort(
    (a, b) => a.score - b.score || DIMENSION_META.findIndex((m) => m.key === a.key) - DIMENSION_META.findIndex((m) => m.key === b.key)
  );
}