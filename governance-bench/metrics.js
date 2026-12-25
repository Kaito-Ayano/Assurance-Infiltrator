// GovernanceBench — deterministic metrics from read-only audit_run_v1 + review_decision_v1 data.
// Course grounding (Xiaozhe Agent Course, Story lessons 37, 45, 46):
// - Metrics look at trends across runs; they are derived from public evidence, never from hidden CoT.
// - Acceptance evidence includes tool calls, citations, trace ids, review decisions, tokens and latency.
// - A missing value is reported as unknown/not_reported, never silently turned into a fabricated number.
// Every numeric output is finite; the only null numeric field is an explicitly unreported cost amount.

import { isPlainObject } from './import.js';

const RATE_FIELDS = [
  'auto_pass_rate',
  'human_review_rate',
  'override_rate',
  'evidence_request_rate',
  'citation_failure_rate',
  'tool_error_rate',
  'hitl_coverage',
  'trace_coverage',
  'grounding_coverage',
  'cost_reporting_rate',
  'evaluation_evidence_rate',
  'feedback_note_coverage',
  'reviewed_case_rate',
  'mock_run_ratio',
];

function round(value, digits = 6) {
  const factor = 10 ** digits;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

function safeRatio(numerator, denominator) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  const value = numerator / denominator;
  return Number.isFinite(value) ? round(Math.max(0, Math.min(1, value))) : 0;
}

function finiteNumber(value) {
  return Number.isFinite(value) ? value : null;
}

function average(values) {
  if (!values.length) return 0;
  const total = values.reduce((sum, value) => sum + value, 0);
  return round(total / values.length, 3);
}

function p95NearestRank(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil(sorted.length * 0.95) - 1);
  return round(sorted[index], 3);
}

function hasValidTrace(run) {
  return typeof run?.sentry?.trace_id === 'string' && run.sentry.trace_id.trim().length >= 8;
}

function hasEvaluationEvidence(run) {
  const blocks = [run?.evaluation, run?.eval_report].filter((item) => isPlainObject(item));
  return blocks.some((block) => {
    if (block.schema_version === 'eval_report_v1') return true;
    if (Number.isFinite(block.passed) && Number.isFinite(block.failed)) return true;
    if (Number.isFinite(block.total) && Number.isFinite(block.passed)) return true;
    return false;
  });
}

function caseCitationFailed(caseItem) {
  const cv = caseItem?.citation_verification || {};
  const hasStandardRefs =
    (Array.isArray(caseItem?.accounting_refs) ? caseItem.accounting_refs.length : 0) +
      (Array.isArray(caseItem?.audit_refs) ? caseItem.audit_refs.length : 0) >
    0;
  const rowBad = (Array.isArray(cv.results) ? cv.results : []).some((row) => {
    const status = String(row?.status || '').toUpperCase();
    if (!['WRONG_SLOT', 'NOT_APPLICABLE', 'MISSING', 'FAILED', 'UNSUPPORTED', 'REJECTED'].includes(status)) return false;
    // An evidence-gap row is an intentional human-review signal (missing document), not a citation failure.
    if (row?.slot === 'evidence' && status === 'MISSING') return false;
    return true;
  });
  if (cv.has_wrong_slot === true || cv.has_missing_citation === true || rowBad) return true;
  return hasStandardRefs && cv.all_standard_citations_verified !== true;
}

function caseIsGrounded(caseItem) {
  const status = String(caseItem?.basis_status || '');
  if (!['supported', 'partial'].includes(status)) return false;
  if (caseCitationFailed(caseItem)) return false;
  const refs = [
    ...(Array.isArray(caseItem?.policy_refs) ? caseItem.policy_refs : []),
    ...(Array.isArray(caseItem?.accounting_refs) ? caseItem.accounting_refs : []),
    ...(Array.isArray(caseItem?.audit_refs) ? caseItem.audit_refs : []),
  ];
  return refs.length > 0;
}

function toolTotalsForRun(run) {
  const summary = isPlainObject(run.summary) ? run.summary : {};
  if (Number.isFinite(summary.tool_calls)) {
    const calls = Math.max(0, summary.tool_calls);
    const errors = Number.isFinite(summary.tool_errors) ? Math.max(0, Math.min(calls, summary.tool_errors)) : 0;
    return { calls, errors };
  }
  let calls = 0;
  let errors = 0;
  for (const caseItem of Array.isArray(run.cases) ? run.cases : []) {
    const rows = Array.isArray(caseItem.tool_calls) ? caseItem.tool_calls : [];
    calls += rows.length;
    errors += rows.filter((row) => row?.ok === false).length;
  }
  return { calls, errors };
}

function aggregateCost(runCosts) {
  const known = runCosts.filter((item) => item.known);
  const unknownRuns = runCosts.length - known.length;
  const currencies = Array.from(new Set(known.map((item) => item.currency).filter(Boolean)));
  if (known.length === 0) {
    return {
      status: 'not_reported',
      amount: null,
      currency: null,
      currencies: [],
      known_runs: 0,
      unknown_runs: unknownRuns,
      note: 'Per-run cost was not reported. Sentry aggregate estimates are not a single-run cost.',
    };
  }
  if (currencies.length > 1) {
    return {
      status: 'mixed',
      amount: null,
      currency: null,
      currencies,
      known_runs: known.length,
      unknown_runs: unknownRuns,
      note: 'Multiple currencies were reported; totals are not summed across currencies.',
    };
  }
  const amount = round(
    known.reduce((sum, item) => sum + item.amount, 0),
    6
  );
  const status = unknownRuns > 0 ? 'partial' : 'reported';
  return {
    status,
    amount,
    currency: currencies[0] || null,
    currencies,
    known_runs: known.length,
    unknown_runs: unknownRuns,
    note:
      status === 'partial'
        ? 'Only runs with an explicit finite cost amount are summed; unknown runs are excluded.'
        : 'Sum of finite per-run cost estimates reported in the imported audit_run files.',
  };
}

export function computeMetrics(dataset) {
  const runs = Array.isArray(dataset?.runs) ? dataset.runs : [];
  const decisions = Array.isArray(dataset?.decisions) ? dataset.decisions : [];
  const decisionByKey = new Map(decisions.map((item) => [`${item.run_id}:${item.case_id}`, item]));

  let casesCount = 0;
  let humanReviewCases = 0;
  let autoPassCases = 0;
  let citationFailureCases = 0;
  let groundedCases = 0;
  let reviewedCases = 0;
  let hitlCoveredCases = 0;
  let pendingHumanReviewCases = 0;
  let toolCalls = 0;
  let toolErrors = 0;
  let traceRuns = 0;
  let evaluationRuns = 0;
  let liveRuns = 0;
  let mockRuns = 0;
  let designRuns = 0;
  let knownTokenRuns = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  const latencies = [];
  const runCosts = [];

  for (const run of runs) {
    if (run.mode === 'live') liveRuns += 1;
    else if (run.mode === 'mock') mockRuns += 1;
    else designRuns += 1;

    if (hasValidTrace(run)) traceRuns += 1;
    if (hasEvaluationEvidence(run)) evaluationRuns += 1;

    // Only live runs carry wall-clock timing. Scripted mock/design runs have no real latency,
    // so counting their placeholder milliseconds would fabricate a 0.00 s P95.
    const latency = run.mode === 'live' ? finiteNumber(run?.summary?.latency_ms) : null;
    if (latency !== null) latencies.push(latency);

    const tools = toolTotalsForRun(run);
    toolCalls += tools.calls;
    toolErrors += tools.errors;

    const usage = isPlainObject(run?.model?.usage) ? run.model.usage : {};
    const usageStatus = String(usage.status || '').toLowerCase();
    const tokenTotal = finiteNumber(usage.total_tokens);
    if (tokenTotal !== null && usageStatus !== 'unknown') {
      knownTokenRuns += 1;
      totalTokens += tokenTotal;
      if (Number.isFinite(usage.input_tokens)) inputTokens += usage.input_tokens;
      if (Number.isFinite(usage.output_tokens)) outputTokens += usage.output_tokens;
    }

    const cost = isPlainObject(run?.summary?.cost_estimate) ? run.summary.cost_estimate : {};
    const costStatus = String(cost.status || '').toLowerCase();
    const amount = finiteNumber(cost.amount);
    const known = ['estimated', 'reported', 'known'].includes(costStatus) && amount !== null;
    runCosts.push({
      known,
      amount: known ? amount : null,
      currency: known && typeof cost.currency === 'string' && cost.currency.trim() ? cost.currency.trim() : null,
    });

    for (const caseItem of Array.isArray(run.cases) ? run.cases : []) {
      casesCount += 1;
      const key = `${run.run_id}:${caseItem.case_id}`;
      const decision = decisionByKey.get(key) || null;
      const humanRequired = caseItem?.human_review_required === true;

      if (humanRequired) humanReviewCases += 1;
      if (caseItem?.verdict === 'pass_suggest' && !humanRequired) autoPassCases += 1;
      if (caseCitationFailed(caseItem)) citationFailureCases += 1;
      if (caseIsGrounded(caseItem)) groundedCases += 1;
      if (decision) {
        reviewedCases += 1;
        if (humanRequired) hitlCoveredCases += 1;
      } else if (humanRequired) {
        pendingHumanReviewCases += 1;
      }
    }
  }

  const decisionCounts = { adopt: 0, reject: 0, request_evidence: 0 };
  let nonAdoptDecisions = 0;
  let nonAdoptWithNote = 0;
  for (const decision of decisions) {
    if (Object.prototype.hasOwnProperty.call(decisionCounts, decision.decision)) {
      decisionCounts[decision.decision] += 1;
    }
    if (decision.decision === 'reject' || decision.decision === 'request_evidence') {
      nonAdoptDecisions += 1;
      if (typeof decision.note === 'string' && decision.note.trim()) nonAdoptWithNote += 1;
    }
  }

  const decisionDenominator = decisions.length;
  const metrics = {
    runs: runs.length,
    cases: casesCount,
    decisions: decisionDenominator,
    human_review_cases: humanReviewCases,
    human_review_cases_covered: hitlCoveredCases,
    pending_human_review_cases: pendingHumanReviewCases,
    reviewed_cases: reviewedCases,
    auto_pass_cases: autoPassCases,
    citation_failure_cases: citationFailureCases,
    grounded_cases: groundedCases,
    trace_runs: traceRuns,
    evaluation_runs: evaluationRuns,
    live_runs: liveRuns,
    mock_runs: mockRuns,
    design_runs: designRuns,
    mode:
      runs.length === 0
        ? 'empty'
        : liveRuns > 0 && mockRuns === 0 && designRuns === 0
          ? 'live'
          : liveRuns > 0
            ? 'mixed'
            : 'mock',

    decision_counts: decisionCounts,
    non_adopt_decisions: nonAdoptDecisions,
    non_adopt_with_note: nonAdoptWithNote,

    auto_pass_rate: safeRatio(autoPassCases, casesCount),
    human_review_rate: safeRatio(humanReviewCases, casesCount),
    override_rate: safeRatio(decisionCounts.reject, decisionDenominator),
    evidence_request_rate: safeRatio(decisionCounts.request_evidence, decisionDenominator),
    citation_failure_rate: safeRatio(citationFailureCases, casesCount),
    tool_error_rate: safeRatio(toolErrors, toolCalls),
    hitl_coverage: humanReviewCases > 0 ? safeRatio(hitlCoveredCases, humanReviewCases) : casesCount > 0 ? 1 : 0,
    trace_coverage: safeRatio(traceRuns, runs.length),
    grounding_coverage: safeRatio(groundedCases, casesCount),
    cost_reporting_rate: safeRatio(runCosts.filter((item) => item.known).length, runs.length),
    evaluation_evidence_rate: safeRatio(evaluationRuns, runs.length),
    feedback_note_coverage: safeRatio(nonAdoptWithNote, nonAdoptDecisions),
    reviewed_case_rate: safeRatio(reviewedCases, casesCount),
    mock_run_ratio: safeRatio(mockRuns + designRuns, runs.length),

    tool_calls: toolCalls,
    tool_errors: toolErrors,
    latency_samples: latencies.length,
    avg_latency_ms: average(latencies),
    p95_latency_ms: p95NearestRank(latencies),
    known_token_runs: knownTokenRuns,
    unknown_token_runs: runs.length - knownTokenRuns,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    cost_estimate: aggregateCost(runCosts),
  };

  // Defensive invariant: no numeric field may ever be NaN or Infinity.
  for (const field of RATE_FIELDS) {
    if (!Number.isFinite(metrics[field])) metrics[field] = 0;
  }
  for (const field of ['avg_latency_ms', 'p95_latency_ms', 'input_tokens', 'output_tokens', 'total_tokens']) {
    if (!Number.isFinite(metrics[field])) metrics[field] = 0;
  }
  if (metrics.cost_estimate.amount !== null && !Number.isFinite(metrics.cost_estimate.amount)) {
    metrics.cost_estimate = { ...metrics.cost_estimate, amount: null, status: 'not_reported' };
  }
  return metrics;
}