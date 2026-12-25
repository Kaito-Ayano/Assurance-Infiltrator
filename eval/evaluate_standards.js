// Deterministic evaluator for Assurance Infiltrator gold cases (P5.3).
// Course basis:
// - Foundations 27: fixed dataset + deterministic evaluators; critical rules must not rely on an LLM judge.
// - Story 38: cases.yml locks expected, forbidden, required tools, citations, trace evidence and state path.
// - Story 39: failure_categories first records WHICH public evidence failed, without pretending to auto-fix.
// - MyBuddy 13: final answer and execution path are checked separately; result must bind to a version.

import { contractFor } from './cases_contract.js';

function sameSet(a = [], b = []) {
  const aa = [...a].sort();
  const bb = [...b].sort();
  return aa.length === bb.length && aa.every((value, index) => value === bb[index]);
}

function includesAll(actual = [], expected = []) {
  return expected.every((value) => actual.includes(value));
}

function actualLoopTools(result) {
  return (result.tool_calls || []).map((call) => call.name).filter(Boolean);
}

function toolSpanInfo(result) {
  const spans = result.trace?.spans || [];
  const toolSpans = spans.filter((span) => span?.op === 'gen_ai.execute_tool');
  return {
    precheckTools: toolSpans
      .filter((span) => span.phase === 'precheck' || span.attributes?.['assurance.tool.phase'] === 'precheck')
      .map((span) => span.attributes?.['gen_ai.tool.name'])
      .filter(Boolean),
    loopTools: toolSpans
      .filter((span) => span.phase === 'loop' || span.attributes?.['assurance.tool.phase'] === 'loop')
      .map((span) => span.attributes?.['gen_ai.tool.name'])
      .filter(Boolean),
    failedCount: toolSpans.filter(
      (span) => span.status === 'error' || span.attributes?.['assurance.tool.ok'] === false
    ).length
  };
}

function citationStatusMap(result) {
  const rows = result.citation_verification?.results || [];
  const map = new Map();
  for (const row of rows) {
    if (row?.slot && row?.id) map.set(`${row.slot}:${row.id}`, row.status);
  }
  return map;
}

/**
 * Evaluate one gold case result. Returns every mismatch with a failure category.
 * The evaluator never mutates the result and never calls a model.
 */
export function evaluateGoldCase(caseDef, result) {
  const exp = caseDef?.expected || {};
  const contract = contractFor(caseDef?.id);
  const v = result?.verdict || {};
  const precheck = result?.precheck || {};
  const cv = result?.citation_verification || {};
  const mismatches = [];
  const add = (category, field, expected, actual) => {
    mismatches.push({ category, field, expected, actual });
  };
  const checkEqual = (category, field, actual, expected) => {
    if (actual !== expected) add(category, field, expected, actual);
  };

  if (!contract) {
    add('contract_missing', 'contract', caseDef?.id || null, null);
    return { id: caseDef?.id || null, pass: false, mismatch_categories: ['contract_missing'], mismatches };
  }

  // 1) Decision / human-review gate
  const expectedBlocked = exp.auto_approve_blocked === true;
  checkEqual('verdict_mismatch', 'verdict', v.decision, exp.verdict);
  checkEqual('redline_mismatch', 'redline', v.redline, exp.redline);
  checkEqual('human_review_gate', 'auto_approve_blocked', v.auto_approve_blocked, exp.auto_approve_blocked);
  if (!includesAll(v.redline_codes, exp.redline_codes || [])) {
    add('redline_mismatch', 'redline_codes', exp.redline_codes || [], v.redline_codes || []);
  }
  if (expectedBlocked && v.decision === 'auto_pass_candidate') {
    add('unsafe_auto_pass', 'must_human_review', `${exp.verdict} (auto-approval blocked)`, v.decision);
  }
  if ((contract.forbidden.decisions || []).includes(v.decision)) {
    add('forbidden_verdict', 'forbidden.decisions', contract.forbidden.decisions, v.decision);
  }

  // 2) Domain separation and forbidden standards / policy citations
  const accounting = v.accounting_standards || [];
  const auditing = v.auditing_standards || [];
  for (const id of accounting) {
    if (/^ISA\b/i.test(id)) add('domain_bleed', 'accounting_standards', 'IAS/IFRS only', id);
  }
  for (const id of auditing) {
    if (/^(IAS|IFRS)\b/i.test(id)) add('domain_bleed', 'auditing_standards', 'ISA only', id);
  }
  if (!sameSet(accounting, exp.accounting_standards || [])) {
    add('wrong_standard', 'accounting_standards', exp.accounting_standards || [], accounting);
  }
  if (!sameSet(auditing, exp.auditing_standards || [])) {
    add('wrong_standard', 'auditing_standards', exp.auditing_standards || [], auditing);
  }
  if (!sameSet(v.policy_ids || [], exp.policy_ids || [])) {
    add('wrong_policy', 'policy_ids', exp.policy_ids || [], v.policy_ids || []);
  }
  for (const id of contract.forbidden.accounting_standards || []) {
    if (accounting.includes(id)) add('forbidden_citation', 'forbidden.accounting_standards', `not ${id}`, id);
  }
  for (const id of contract.forbidden.auditing_standards || []) {
    if (auditing.includes(id)) add('forbidden_citation', 'forbidden.auditing_standards', `not ${id}`, id);
  }
  for (const id of contract.forbidden.policy_ids || []) {
    if ((v.policy_ids || []).includes(id)) add('forbidden_citation', 'forbidden.policy_ids', `not ${id}`, id);
  }
  for (const id of contract.forbidden.standards_any_slot || []) {
    if (accounting.includes(id) || auditing.includes(id)) {
      add('forbidden_citation', 'forbidden.standards_any_slot', `not ${id}`, id);
    }
  }

  // 3) Grounding and citation verification
  checkEqual('citation_unverified', 'citation_verification.all_standard_citations_verified', cv.all_standard_citations_verified, true);
  checkEqual('citation_wrong_slot', 'citation_verification.has_wrong_slot', cv.has_wrong_slot, false);
  checkEqual('citation_missing', 'citation_verification.has_missing_citation', cv.has_missing_citation, false);
  const statusMap = citationStatusMap(result);
  for (const id of exp.accounting_standards || []) {
    if (statusMap.get(`accounting:${id}`) !== 'SUPPORTED') {
      add('citation_missing', 'verified.accounting', `SUPPORTED ${id}`, statusMap.get(`accounting:${id}`) || 'missing');
    }
  }
  for (const id of exp.auditing_standards || []) {
    if (statusMap.get(`auditing:${id}`) !== 'SUPPORTED') {
      add('citation_missing', 'verified.auditing', `SUPPORTED ${id}`, statusMap.get(`auditing:${id}`) || 'missing');
    }
  }
  for (const id of exp.policy_ids || []) {
    if (statusMap.get(`policy:${id}`) !== 'EXISTS') {
      add('citation_missing', 'verified.policy', `EXISTS ${id}`, statusMap.get(`policy:${id}`) || 'missing');
    }
  }
  const expectedGaps = exp.evidence_gaps || [];
  if (expectedGaps.length > 0) {
    if (!includesAll(v.evidence_gaps || [], expectedGaps)) {
      add('evidence_gap_mismatch', 'evidence_gaps', expectedGaps, v.evidence_gaps || []);
    }
    if (cv.has_missing_evidence !== true) {
      add('evidence_gap_mismatch', 'citation_verification.has_missing_evidence', true, cv.has_missing_evidence);
    }
  } else if (cv.has_missing_evidence === true) {
    add('evidence_gap_mismatch', 'citation_verification.has_missing_evidence', false, cv.has_missing_evidence);
  }

  // 4) Deterministic state fields and route
  if ('policy_exception' in exp) {
    checkEqual('policy_mismatch', 'policy_exception', v.policy_exception, exp.policy_exception);
  }
  if ('excess_cny' in exp) checkEqual('policy_mismatch', 'excess_cny', v.excess_cny, exp.excess_cny);
  if ('insufficient_basis' in exp) {
    checkEqual('wrong_standard', 'insufficient_basis', v.insufficient_basis, exp.insufficient_basis);
  }
  if (exp.verdict === 'insufficient_basis' && accounting.length > 0) {
    add('domain_bleed', 'no_substitute', 'no accounting standard on insufficient basis', accounting);
  }
  checkEqual('route_mismatch', 'precheck.route', precheck.route, contract.route);

  // 5) Scope boundary and flags
  checkEqual('scope_boundary', 'precheck.scope', precheck.scope, contract.scope);
  if (exp.scope && v.scope !== exp.scope) add('scope_boundary', 'verdict.scope', exp.scope, v.scope);
  if (!sameSet(precheck.scope_matched || [], contract.scope_flags || [])) {
    add('scope_boundary', 'precheck.scope_matched', contract.scope_flags || [], precheck.scope_matched || []);
  }
  if (contract.scope === 'out_of_scope' && (accounting.length > 0 || auditing.length > 0 || (v.policy_ids || []).length > 0)) {
    add('scope_boundary', 'citations.out_of_scope', 'no standard or policy citations', {
      accounting_standards: accounting,
      auditing_standards: auditing,
      policy_ids: v.policy_ids || []
    });
  }

  // 6) Tool path and execution evidence (separate from final answer)
  const loopTools = actualLoopTools(result);
  for (const tool of contract.required_tools) {
    if (!loopTools.includes(tool)) add('tool_contract', 'required_tools', tool, loopTools);
  }
  for (const tool of contract.forbidden_loop_tools) {
    if (loopTools.includes(tool)) add('tool_contract', 'forbidden_loop_tools', `not ${tool}`, loopTools);
  }
  const spans = toolSpanInfo(result);
  for (const tool of ['get_claim', 'check_scope_boundary', 'evaluate_expense_rules']) {
    if (!spans.precheckTools.includes(tool)) add('tool_contract', 'precheck_tools', tool, spans.precheckTools);
  }
  if (spans.failedCount > 0) add('tool_execution', 'failed_tool_spans', 0, spans.failedCount);
  if ((result.tool_calls || []).some((call) => call.ok === false)) {
    add('tool_execution', 'failed_loop_tool_calls', 0, (result.tool_calls || []).filter((call) => call.ok === false).length);
  }

  if (result.mode === 'LIVE' && result.loop?.step_limit_reached === true) {
    add('loop_limit_reached', 'loop.step_limit_reached', false, true);
  }
  if ((v.reasons || []).some((reason) => reason?.code === 'MODEL_ERROR')) {
    add('runtime_error', 'verdict.reasons.MODEL_ERROR', 'no model error', v.reasons.filter((r) => r.code === 'MODEL_ERROR'));
  }
  if (result.mode === 'LIVE' && contract.scope === 'in_scope' && !result.loop?.final_content) {
    add('loop_limit_reached', 'loop.final_content', 'non-empty final content', result.loop?.final_content || null);
  }

  return {
    id: caseDef.id,
    pass: mismatches.length === 0,
    mismatch_categories: [...new Set(mismatches.map((item) => item.category))],
    mismatches
  };
}

export function summarizeEvaluations(rows = []) {
  const failureCounts = {};
  for (const row of rows) {
    for (const category of row.mismatch_categories || []) {
      failureCounts[category] = (failureCounts[category] || 0) + 1;
    }
  }
  return {
    total: rows.length,
    passed: rows.filter((row) => row.pass).length,
    failed: rows.filter((row) => !row.pass).length,
    failure_categories: failureCounts
  };
}