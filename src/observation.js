/**
 * ToolResult -> Observation boundary.
 *
 * Course basis:
 * - 01_基础通识/03_Agent 执行循环: tools return an observation to the model.
 * - 01_基础通识/10_工具参数和错误处理: tool failures become safe, actionable messages.
 * - 02_小哲电商客服Agent/故事课/第20课_ToolResult 与 Observation: filter, desensitise,
 *   compress and structure raw ToolResult before it enters the model context; record
 *   omitted_fields and next_action.
 *
 * The raw tool result stays in the internal run record and telemetry redactor.
 * Only this safe Observation is sent back to the model.
 */

const CLARIFICATION_ERROR_CODES = new Set([
  'MISSING_ARGUMENT',
  'INVALID_ARGUMENTS',
  'INVALID_DOMAIN',
  'INVALID_QUERY',
  'INVALID_TOPIC',
  'UNKNOWN_TOOL'
]);

function errorObservation(name, error) {
  const code = error?.code || 'TOOL_ERROR';
  const message = error?.message || 'Tool execution failed.';
  return {
    status: 'error',
    summary: `${name} failed: ${code} — ${message}`,
    facts: { error_code: code, error_message: message },
    omitted_fields: ['stack', 'raw_exception'],
    next_action: CLARIFICATION_ERROR_CODES.has(code) ? 'ask_clarification' : 'fallback_answer'
  };
}

function missingResultObservation(name, result) {
  const code = result?.error?.code || 'EMPTY_RESULT';
  const message = result?.error?.message || `${name} returned no usable result.`;
  return {
    status: 'error',
    summary: `${name} returned no usable result: ${code} — ${message}`,
    facts: { error_code: code, error_message: message },
    omitted_fields: ['raw_payload'],
    next_action: 'fallback_answer'
  };
}

function getClaimObservation(result) {
  const claim = result.claim;
  if (!claim || typeof claim !== 'object') return missingResultObservation('get_claim', result);
  const missing = Array.isArray(claim.missing_documents) ? claim.missing_documents : [];
  return {
    status: 'ok',
    summary: `Claim ${claim.claim_id}: ${claim.title || 'untitled'}; CNY ${claim.amount_cny ?? 'unknown'}; category ${claim.category || 'unknown'}; missing documents: ${missing.join(', ') || 'none'}.`,
    facts: {
      claim_id: claim.claim_id || null,
      title: claim.title || null,
      vendor: claim.vendor || null,
      amount_cny: claim.amount_cny ?? null,
      category: claim.category || null,
      approval: claim.approval || {},
      documents: Array.isArray(claim.documents) ? claim.documents : [],
      missing_documents: missing
    },
    omitted_fields: ['description', 'submitted_by', 'approver', 'po'],
    next_action: 'answer_user'
  };
}

function evaluateExpenseRulesObservation(result) {
  const flags = Array.isArray(result.flags) ? result.flags : [];
  const policyHits = Array.isArray(result.policy_hits) ? result.policy_hits : [];
  const evidenceGaps = Array.isArray(result.evidence_gaps) ? result.evidence_gaps : [];
  return {
    status: 'ok',
    summary: `Deterministic pre-check: scope=${result.scope || 'unknown'}; redline=${Boolean(result.redline)}; route=${result.route || 'unknown'}; evidence gaps=${evidenceGaps.join(', ') || 'none'}.`,
    facts: {
      scope: result.scope || null,
      redline: Boolean(result.redline),
      redline_codes: Array.isArray(result.redline_codes) ? result.redline_codes : [],
      flags: flags.map((flag) => ({ code: flag.code, severity: flag.severity, message: flag.message })),
      policy_hits: policyHits.map((hit) => ({ id: hit.id, ref: hit.ref })),
      policy_exception: Boolean(result.policy_exception),
      excess_cny: result.excess_cny ?? 0,
      evidence_gaps: evidenceGaps,
      route: result.route || null,
      auto_approve_blocked: Boolean(result.auto_approve_blocked)
    },
    omitted_fields: [
      'claim_id',
      'case_type',
      'scope_matched',
      'flags[].policy_refs',
      'policy_hits[].text',
      'policy_hits[].version'
    ],
    next_action: 'answer_user'
  };
}

function lookupCompanyPolicyObservation(result) {
  const raw = Array.isArray(result.results) ? result.results : [];
  const results = raw.map((policy) => ({
    id: policy.id,
    version: policy.version,
    title: policy.title,
    sections: Array.isArray(policy.sections)
      ? policy.sections.map((section) => ({ ref: section.ref, text: section.text }))
      : []
  }));
  const hasResults = results.length > 0;
  return {
    status: 'ok',
    summary: hasResults
      ? `Found ${results.length} company policy record(s): ${results.map((p) => `${p.id} v${p.version}`).join(', ')}.`
      : `No company policy matched${result.reason ? ` (${result.reason})` : ''}; do not invent one.`,
    facts: {
      results,
      reason: result.reason || null,
      note: result.note || null
    },
    omitted_fields: ['results[].keywords', 'results[].source_url', 'results[].text_type', 'results[].score'],
    next_action: hasResults ? 'answer_user' : 'fallback_answer'
  };
}

function retrieveStandardObservation(result) {
  const raw = Array.isArray(result.results) ? result.results : [];
  const results = raw.map((standard) => ({
    id: standard.id,
    domain: standard.domain,
    title: standard.title,
    paraphrase: standard.paraphrase,
    not_for: standard.not_for
  }));
  const hasResults = results.length > 0;
  const missing = Array.isArray(result.missing_standards) ? result.missing_standards : [];
  return {
    status: 'ok',
    summary: hasResults
      ? `Retrieved ${results.length} controlled standard card(s): ${results.map((s) => `${s.domain}:${s.id}`).join(', ')}.`
      : `No controlled standard matched${result.reason ? ` (${result.reason})` : ''}${missing.length ? `; missing: ${missing.join(', ')}` : ''}. Do not substitute another standard.`,
    facts: {
      results,
      reason: result.reason || null,
      missing_standards: missing,
      note: result.note || null
    },
    omitted_fields: ['results[].source_url', 'results[].text_type', 'results[].score'],
    next_action: hasResults ? 'answer_user' : 'fallback_answer'
  };
}

function verifyCitationsObservation(result) {
  const raw = Array.isArray(result.results) ? result.results : [];
  const results = raw.map((entry) => ({
    slot: entry.slot,
    id: entry.id,
    status: entry.status,
    title: entry.title || null,
    detail: entry.detail || null
  }));
  const verified = results.filter((entry) => ['SUPPORTED', 'EXISTS'].includes(entry.status)).length;
  const badCitation = Boolean(result.has_wrong_slot || result.has_missing_citation || result.has_not_applicable);
  return {
    status: 'ok',
    summary: `Citation verification: ${verified}/${results.length} supported or existing; wrong_slot=${Boolean(result.has_wrong_slot)}; missing_citation=${Boolean(result.has_missing_citation)}; not_applicable=${Boolean(result.has_not_applicable)}; missing_evidence=${Boolean(result.has_missing_evidence)}.`,
    facts: {
      results,
      checked_question_type: result.checked_question_type || null,
      checked_topics: Array.isArray(result.checked_topics) ? result.checked_topics : [],
      all_standard_citations_verified: Boolean(result.all_standard_citations_verified),
      has_wrong_slot: Boolean(result.has_wrong_slot),
      has_missing_citation: Boolean(result.has_missing_citation),
      has_not_applicable: Boolean(result.has_not_applicable),
      has_missing_evidence: Boolean(result.has_missing_evidence)
    },
    omitted_fields: ['input_citations_raw_echo'],
    next_action: badCitation ? 'fallback_answer' : 'answer_user'
  };
}

function checkScopeBoundaryObservation(result) {
  return {
    status: 'ok',
    summary: result.message || (result.in_scope ? 'In scope for pre-audit assistance.' : 'Out of scope request.'),
    facts: {
      in_scope: Boolean(result.in_scope),
      scope: result.scope || null,
      matched: Array.isArray(result.matched) ? result.matched : []
    },
    omitted_fields: ['request_text'],
    next_action: 'answer_user'
  };
}

/**
 * Convert one internal ToolResult (or tool error) into the safe Observation
 * that is sent back to the model.
 */
export function buildObservation(name, result = null, error = null) {
  if (error) return errorObservation(name, error);
  if (!result || typeof result !== 'object' || result.ok === false) {
    return missingResultObservation(name, result);
  }

  switch (name) {
    case 'get_claim':
      return getClaimObservation(result);
    case 'evaluate_expense_rules':
      return evaluateExpenseRulesObservation(result);
    case 'lookup_company_policy':
      return lookupCompanyPolicyObservation(result);
    case 'retrieve_standard':
      return retrieveStandardObservation(result);
    case 'verify_citations':
      return verifyCitationsObservation(result);
    case 'check_scope_boundary':
      return checkScopeBoundaryObservation(result);
    default:
      return {
        status: 'error',
        summary: `Unknown tool: ${name}`,
        facts: { error_code: 'UNKNOWN_TOOL', error_message: `Unknown tool: ${name}` },
        omitted_fields: ['raw_payload'],
        next_action: 'ask_clarification'
      };
  }
}