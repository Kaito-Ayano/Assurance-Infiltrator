// Adapter from the agent's run artifact to the frozen audit_run_v1 hand-off.
// Pure ES module: it runs in Node (hand-off script/tests) and in the browser (legacy file import).
// The adapter is deterministic and never calls a model or Sentry.

import {
  AUDIT_SCHEMA_VERSION,
  DECISION_OPTIONS,
  FOOTER_BOUNDARY,
  isPlainObject,
  validateAuditRun,
} from './schema.js';
import { buildRelationships } from './relationships.js';

function fnv1a(text, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function reviewTokenFor(runId, caseId, createdAt = '') {
  const base = `${runId}::${caseId}::${createdAt}`;
  return `rvw_${fnv1a(base)}${fnv1a(base, 0x9e3779b9)}`;
}

function unique(values) {
  return Array.from(new Set(values.filter((value) => typeof value === 'string' && value.trim()).map((v) => v.trim())));
}

function safeString(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function countWords(value) {
  return String(value || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function normalizeMode(mode) {
  const value = String(mode || '').toLowerCase();
  return value === 'live' ? 'live' : value === 'design' ? 'design' : 'mock';
}

function mapVerdict(verdict, precheck) {
  const decision = String(verdict.decision || '').toLowerCase();
  if (decision === 'insufficient_basis' || verdict.insufficient_basis === true) return 'insufficient_basis';
  if (decision === 'out_of_scope' || precheck.scope === 'out_of_scope') return 'out_of_scope';
  if (decision === 'human_review' || verdict.auto_approve_blocked === true) return 'human_review_required';
  if (decision === 'reject' || decision === 'reject_suggest') return 'reject_suggest';
  if (decision === 'auto_pass_candidate' || decision === 'auto_approved') return 'pass_suggest';
  return 'human_review_required';
}

function mapQuestionType(result, claim) {
  const category = String(claim.category || '');
  const caseType = String(result.case?.type || '').toLowerCase();
  if (caseType === 'audit' || category.startsWith('audit') || category === 'related_party') return 'audit_procedure';
  if (category === 'sales_rebate' || category === 'rd_contractor' || category === 'lease') return 'accounting_treatment';
  if (category === 'capex_split' || category === 'policy_exception') return 'policy_control';
  return 'accounting_treatment';
}

function mapConclusionType(verdictValue, questionType) {
  if (verdictValue === 'out_of_scope') return 'out_of_scope';
  if (verdictValue === 'insufficient_basis') return 'insufficient_information';
  if (questionType === 'audit_procedure') return 'audit_procedure';
  if (verdictValue === 'reject_suggest') return 'control_exception';
  return 'accounting_treatment';
}

function mapBasisStatus(verdictValue, cv, evidenceGaps) {
  if (verdictValue === 'out_of_scope') return 'out_of_scope';
  if (verdictValue === 'insufficient_basis') return 'insufficient';
  if (cv.all_standard_citations_verified === false || cv.has_wrong_slot === true || cv.has_missing_citation === true) {
    return 'partial';
  }
  if ((evidenceGaps || []).length > 0 || cv.has_missing_evidence === true) return 'partial';
  return 'supported';
}

function mapReviewReasonCodes(verdict, precheck) {
  const codes = [];
  const add = (value) => {
    if (typeof value === 'string' && value.trim()) codes.push(value.trim());
  };
  for (const reason of verdict.reasons || []) {
    const code = String(reason?.code || '').toUpperCase();
    if (code === 'RED_LINE') add('REDLINE');
    else if (code === 'EVIDENCE_GAP') add('EVIDENCE_GAP');
    else if (code === 'INSUFFICIENT_BASIS') add('INSUFFICIENT_BASIS');
    else if (code === 'RELATED_PARTY_INDICATOR') add('RELATED_PARTY');
    else if (code === 'SCOPE') add('SCOPE_LIMIT');
    else if (code.includes('CITATION')) add('CITATION_WARNING');
    else if (code) add(code);
  }
  if (precheck.redline === true) add('REDLINE');
  if ((precheck.evidence_gaps || []).length > 0) add('EVIDENCE_GAP');
  if (verdict.insufficient_basis === true) add('INSUFFICIENT_BASIS');
  return unique(codes);
}

function mapLimitations(result, verdict, precheck) {
  const lines = [safeString(result.boundary, FOOTER_BOUNDARY)];
  for (const gap of precheck.evidence_gaps || []) lines.push(`Missing evidence: ${gap}.`);
  if (verdict.insufficient_basis === true) {
    lines.push('Basis status is insufficient: the controlled library does not support a conclusion on the named standard.');
  }
  if (precheck.scope && precheck.scope !== 'in_scope') {
    lines.push(`Scope boundary: ${precheck.scope}.`);
  }
  return unique(lines);
}

function collectUsage(provider = {}) {
  const rows = Array.isArray(provider.chat_usage) ? provider.chat_usage : [];
  if (rows.length === 0) {
    return { input_tokens: null, output_tokens: null, total_tokens: null, status: 'unknown', chat_calls: 0 };
  }
  const known = rows.every((row) => row && row.usage_present !== false && Number.isFinite(row.total_tokens));
  if (!known) {
    const input = rows.reduce((sum, row) => sum + (Number.isFinite(row.input_tokens) ? row.input_tokens : 0), 0);
    const output = rows.reduce((sum, row) => sum + (Number.isFinite(row.output_tokens) ? row.output_tokens : 0), 0);
    const total = rows.reduce((sum, row) => sum + (Number.isFinite(row.total_tokens) ? row.total_tokens : 0), 0);
    return {
      input_tokens: total > 0 ? input : null,
      output_tokens: total > 0 ? output : null,
      total_tokens: total > 0 ? total : null,
      status: 'partial',
      chat_calls: rows.length,
    };
  }
  const input = rows.reduce((sum, row) => sum + row.input_tokens, 0);
  const output = rows.reduce((sum, row) => sum + row.output_tokens, 0);
  const total = rows.reduce((sum, row) => sum + row.total_tokens, 0);
  return { input_tokens: input, output_tokens: output, total_tokens: total, status: 'known', chat_calls: rows.length };
}

function collectToolCalls(result) {
  const spans = result.trace?.spans || [];
  const spanCalls = spans
    .filter((span) => span?.op === 'gen_ai.execute_tool')
    .map((span) => ({
      name: span.attributes?.['gen_ai.tool.name'] || span.name || 'unknown_tool',
      ok: span.attributes?.['assurance.tool.ok'] !== false && span.status !== 'error',
      error_type: span.status === 'error' ? safeString(span.attributes?.['assurance.tool.error_code'], 'tool_error') : null,
      latency_ms: Number.isFinite(span.duration_ms) ? span.duration_ms : null,
      phase: span.attributes?.['assurance.tool.phase'] || null,
    }));
  if (spanCalls.length > 0) return spanCalls;

  const loopCalls = Array.isArray(result.tool_calls) ? result.tool_calls : [];
  return loopCalls.map((call) => ({
    name: call.name || 'unknown_tool',
    ok: call.ok !== false,
    error_type: call.ok === false ? safeString(call.error?.code || call.error?.type, 'tool_error') : null,
    latency_ms: Number.isFinite(call.duration_ms) ? call.duration_ms : null,
    phase: 'loop',
  }));
}

function collectPolicyHits(precheck) {
  return (precheck.policy_hits || []).map((hit) => ({
    id: safeString(hit.id),
    version: safeString(hit.version),
    ref: safeString(hit.ref),
    text: safeString(hit.text),
  }));
}

function collectPolicyRefs(precheck, verdict) {
  const ids = [];
  for (const hit of precheck.policy_hits || []) ids.push(hit.id);
  for (const flag of precheck.flags || []) {
    for (const ref of flag.policy_refs || []) ids.push(ref.id);
  }
  for (const id of verdict.policy_ids || []) ids.push(id);
  return unique(ids);
}

function collectCitationResults(cv) {
  const rows = Array.isArray(cv.results) ? cv.results : [];
  return rows.map((row) => ({
    slot: safeString(row.slot),
    id: safeString(row.id),
    status: safeString(row.status),
    title: safeString(row.title),
    detail: safeString(row.detail),
  }));
}

function collectStandardRefs(verdict, result) {
  const accounting = unique([...(verdict.accounting_standards || []), ...(result.retrieval?.accounting?.results || []).map((r) => r.id)]);
  const auditing = unique([...(verdict.auditing_standards || []), ...(result.retrieval?.auditing?.results || []).map((r) => r.id)]);
  return { accounting, auditing };
}

function collectStandardDetails(result) {
  const pick = (domain) => {
    const rows = result.retrieval?.[domain]?.results || [];
    return rows.map((row) => ({ id: safeString(row.id), title: safeString(row.title), score: row.score ?? null }));
  };
  return {
    accounting: {
      query: safeString(result.retrieval?.accounting?.query),
      results: pick('accounting'),
      missing_standards: Array.isArray(result.retrieval?.accounting?.missing_standards)
        ? result.retrieval.accounting.missing_standards
        : [],
    },
    auditing: {
      query: safeString(result.retrieval?.auditing?.query),
      results: pick('auditing'),
      missing_standards: Array.isArray(result.retrieval?.auditing?.missing_standards)
        ? result.retrieval.auditing.missing_standards
        : [],
    },
  };
}

function adaptCase(result, options) {
  const claim = result.claim;
  const precheck = result.precheck || {};
  const verdict = result.verdict || {};
  const cv = result.citation_verification || {};
  const caseId = safeString(result.case?.id || result.case?.case_id || claim.claim_id, claim.claim_id);
  const verdictValue = mapVerdict(verdict, precheck);
  const questionType = mapQuestionType(result, claim);
  const evidenceGaps = unique(precheck.evidence_gaps || verdict.evidence_gaps || []);
  const standards = collectStandardRefs(verdict, result);
  const policyRefs = collectPolicyRefs(precheck, verdict);
  const citationResults = collectCitationResults(cv);
  const reasonCodes = mapReviewReasonCodes(verdict, precheck);
  const redline = precheck.redline === true || (verdict.redline === true);
  const redlineCodes = unique([...(precheck.redline_codes || []), ...(verdict.redline_codes || [])]);
  const humanReviewRequired =
    verdictValue === 'human_review_required' ||
    verdictValue === 'insufficient_basis' ||
    verdict.auto_approve_blocked === true;
  const conflict = (verdict.reasons || []).some((reason) => /conflict/i.test(String(reason?.code || '')));
  const scopeFlags = ['synthetic_demo_pre_audit', 'not_statutory_audit'];
  if (precheck.scope && precheck.scope !== 'in_scope') scopeFlags.push('out_of_scope');
  if (redline) scopeFlags.push('redline');
  if (evidenceGaps.length > 0) scopeFlags.push('evidence_gaps_present');
  if (claim.related_party_indicator === true) scopeFlags.push('related_party_indicator');

  const providerName = safeString(result.provider?.provider_name || result.provider?.name, 'unknown');
  const modelName = safeString(result.provider?.model, result.provider?.is_model_call === false ? 'none' : 'unknown');
  const opinionSource = result.provider?.is_model_call === false ? 'scripted · no model call' : `${providerName}:${modelName}`;
  const cited = unique([
    ...citationResults.map((row) => row.id),
    ...policyRefs,
    ...standards.accounting,
    ...standards.auditing,
  ]);
  const finalContent = safeString(result.loop?.final_content);
  const riskNotes = [];
  if (redline) riskNotes.push(`REDLINE: ${redlineCodes.join(', ') || 'red line rule hit'}`);
  if (evidenceGaps.length > 0) riskNotes.push(`EVIDENCE_GAP: ${evidenceGaps.join(', ')}`);
  if (cv.all_standard_citations_verified === false) riskNotes.push('CITATION: verification not fully supported');

  return {
    case_id: caseId,
    claim_id: safeString(claim.claim_id, caseId),
    route: safeString(precheck.route, 'standard'),
    question_type: questionType,
    rule_check: {
      scope: safeString(precheck.scope, 'unknown'),
      redline,
      redline_codes: redlineCodes,
      hits: (precheck.flags || []).map((flag) => ({
        code: safeString(flag.code),
        severity: safeString(flag.severity, 'info'),
        message: safeString(flag.message),
        policy_refs: (flag.policy_refs || []).map((ref) => ({
          id: safeString(ref.id),
          ref: safeString(ref.ref),
        })),
      })),
      policy_exception: precheck.policy_exception === true,
      excess_cny: Number.isFinite(precheck.excess_cny) ? precheck.excess_cny : 0,
      evidence_gaps: evidenceGaps,
      policy_hits: collectPolicyHits(precheck),
    },
    policy_refs: policyRefs,
    accounting_refs: standards.accounting,
    audit_refs: standards.auditing,
    citation_verification: {
      results: citationResults,
      all_standard_citations_verified: cv.all_standard_citations_verified === true,
      has_wrong_slot: cv.has_wrong_slot === true,
      has_missing_citation: cv.has_missing_citation === true,
      has_missing_evidence: cv.has_missing_evidence === true,
    },
    basis_status: mapBasisStatus(verdictValue, cv, evidenceGaps),
    conclusion_type: mapConclusionType(verdictValue, questionType),
    verdict: verdictValue,
    human_review_required: humanReviewRequired,
    review_reason_codes: reasonCodes,
    scope_flags: scopeFlags,
    limitations: mapLimitations(result, verdict, precheck),
    llm_opinion: {
      verdict: verdictValue,
      source: opinionSource,
      cited,
      content: finalContent || null,
      content_words: countWords(finalContent),
      conflict,
      risk_notes: riskNotes,
    },
    conflict,
    tool_calls: collectToolCalls(result),
    relationships: buildRelationships(claim),
    claim: {
      claim_id: safeString(claim.claim_id),
      title: safeString(claim.title),
      vendor: safeString(claim.vendor),
      amount_cny: Number.isFinite(claim.amount_cny) ? claim.amount_cny : null,
      category: safeString(claim.category),
      description: safeString(claim.description),
      submitted_by: safeString(claim.submitted_by),
      approver: safeString(claim.approver),
      po: safeString(claim.po),
      approval: isPlainObject(claim.approval) ? claim.approval : {},
      documents: Array.isArray(claim.documents) ? claim.documents.filter((d) => typeof d === 'string') : [],
      missing_documents: Array.isArray(claim.missing_documents)
        ? claim.missing_documents.filter((d) => typeof d === 'string')
        : [],
      related_party_indicator: claim.related_party_indicator === true,
    },
    retrieval: collectStandardDetails(result),
  };
}

function adaptLegacyRun(result, options) {
  if (!isPlainObject(result)) throw new Error('Input is not a JSON object.');
  if (!isPlainObject(result.claim) || !isPlainObject(result.precheck) || !isPlainObject(result.verdict)) {
    throw new Error(
      'Unsupported run file: expected audit_run_v1 or an Assurance Infiltrator run JSON with claim, precheck and verdict.'
    );
  }
  const runId = safeString(result.run_id);
  if (!runId) throw new Error('Run file is missing run_id.');
  const createdAt = safeString(result.created_at);
  const caseItem = adaptCase(result, options);
  const cases = [caseItem];
  const toolCalls = caseItem.tool_calls;
  const usage = collectUsage(result.provider);
  const rootSpan = (result.trace?.spans || []).find((span) => span?.op === 'gen_ai.invoke_agent');
  const latency = Number.isFinite(rootSpan?.duration_ms) ? rootSpan.duration_ms : null;
  const reviewRequired = cases.some((item) => item.human_review_required);
  const spans = result.trace?.spans || [];
  const hasSentrySpan = spans.some((span) => Boolean(span?.sentry_span_id));
  const rawTraceId = safeString(result.trace?.trace_id || rootSpan?.trace_id || result.trace?.sentry?.trace_id);
  // Mock/scripted runs record a local-only span tree; never present its local id as a Sentry trace.
  const traceId = result.trace?.telemetry === 'local_only' || (!hasSentrySpan && !result.trace?.sentry) ? '' : rawTraceId;
  const route = unique(cases.map((item) => item.route)).join('+') || 'standard';

  const doc = {
    schema_version: AUDIT_SCHEMA_VERSION,
    entry: 'Assurance Infiltrator',
    code_version: safeString(options.codeVersion, 'assurance-infiltrator@0.2.0+local'),
    run_id: runId,
    mode: normalizeMode(result.mode),
    created_at: createdAt || null,
    model: {
      provider: safeString(result.provider?.provider_name || result.provider?.name, 'unknown'),
      requested: safeString(result.provider?.model, result.provider?.is_model_call === false ? 'none' : 'unknown'),
      responded: safeString(result.provider?.response_model || result.provider?.model, result.provider?.is_model_call === false ? 'none' : 'unknown'),
      usage,
    },
    sentry: {
      trace_id: traceId || null,
      environment: safeString(result.trace?.sentry?.environment || result.trace?.environment, 'development'),
      release: safeString(result.trace?.sentry?.release, 'assurance-infiltrator@0.2.0'),
      telemetry: traceId ? 'sentry' : 'local_only',
      public_trace: true,
      hidden_cot_exposed: false,
      redaction_applied: true,
    },
    summary: {
      cases: cases.length,
      route,
      latency_ms: latency,
      tool_calls: toolCalls.length,
      tool_errors: toolCalls.filter((call) => !call.ok).length,
      cost_estimate: { status: 'not_reported', amount: null, currency: 'USD' },
    },
    review: {
      token: safeString(options.reviewToken, reviewTokenFor(runId, caseItem.case_id, createdAt)),
      required: reviewRequired,
      required_role: 'audit_manager',
      status: reviewRequired ? 'paused_for_review' : 'completed',
      decision_options: [...DECISION_OPTIONS],
      boundary:
        'The agent may recommend and assemble evidence only. It cannot approve, pay or post. A human reviewer bound to the required role must decide.',
    },
    cases,
    boundary: safeString(result.boundary, FOOTER_BOUNDARY),
  };

  const validation = validateAuditRun(doc);
  if (!validation.ok) throw new Error(`Adapted audit_run failed validation: ${validation.errors.join(' ')}`);
  return doc;
}

/**
 * Accepts a formal audit_run_v1 document or a legacy Assurance Infiltrator run JSON.
 * Returns a validated audit_run_v1 clone; throws a safe Error when invalid.
 */
export function adaptRunResult(input, options = {}) {
  if (!isPlainObject(input)) throw new Error('Input is not a JSON object.');
  if (input.schema_version === AUDIT_SCHEMA_VERSION) {
    const validation = validateAuditRun(input);
    if (!validation.ok) throw new Error(`Invalid audit_run_v1: ${validation.errors.join(' ')}`);
    return JSON.parse(JSON.stringify(input));
  }
  return adaptLegacyRun(input, options);
}