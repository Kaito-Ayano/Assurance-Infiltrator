// Shared, deterministic schema checks for the ReviewDesk hand-off.
// ReviewDesk is the human decision boundary described in 小哲Agent课程 story lessons 30/31:
// the agent can only submit an evidence package; a bound reviewer role must decide;
// request_evidence must name the evidence; and decision_id is the idempotency key.

export const AUDIT_SCHEMA_VERSION = 'audit_run_v1';
export const DECISION_SCHEMA_VERSION = 'review_decision_v1';
export const STATE_SCHEMA_VERSION = 'review_state_v1';
export const DECISION_OPTIONS = Object.freeze(['adopt', 'reject', 'request_evidence']);

export const FOOTER_BOUNDARY =
  'Synthetic demo data. Pre-audit assistance only. Not a statutory audit opinion, tax confirmation or legal advice.';

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/**
 * Deterministic risk warnings for one case. Used by the UI, decision builder and validator.
 * Returns machine codes plus human explanations.
 */
export function getCaseWarnings(caseItem) {
  const warnings = [];
  if (!isPlainObject(caseItem)) return warnings;

  const redline =
    caseItem.rule_check?.redline === true ||
    (Array.isArray(caseItem.rule_check?.redline_codes) && caseItem.rule_check.redline_codes.length > 0);
  if (redline) {
    const codes = caseItem.rule_check?.redline_codes || [];
    warnings.push({
      code: 'REDLINE',
      message: codes.length ? `Red-line rule hit: ${codes.join(', ')}` : 'Red-line rule hit.',
    });
  }

  const cv = caseItem.citation_verification || {};
  if (
    cv.all_standard_citations_verified === false ||
    cv.has_wrong_slot === true ||
    cv.has_missing_citation === true
  ) {
    warnings.push({
      code: 'CITATION_UNVERIFIED',
      message: 'Standard citation verification is not fully supported.',
    });
  }

  if (caseItem.conflict === true) {
    warnings.push({
      code: 'CONFLICT',
      message: 'Accounting / auditing / policy sources conflict on this case.',
    });
  }

  return warnings;
}

export function warningCodes(caseItem) {
  return getCaseWarnings(caseItem).map((item) => item.code);
}

/**
 * Validate an audit_run_v1 hand-off document. Returns { ok, errors }.
 * Errors are safe, human-readable strings without stack traces or raw payloads.
 */
export function validateAuditRun(doc) {
  const errors = [];
  if (!isPlainObject(doc)) return { ok: false, errors: ['audit_run must be a JSON object.'] };

  if (doc.schema_version !== AUDIT_SCHEMA_VERSION) {
    errors.push(`schema_version must be "${AUDIT_SCHEMA_VERSION}".`);
  }
  if (!isNonEmptyString(doc.entry)) errors.push('entry is required.');
  if (!isNonEmptyString(doc.run_id)) errors.push('run_id is required.');
  if (!['live', 'mock', 'design'].includes(doc.mode)) {
    errors.push('mode must be "live", "mock" or "design".');
  }
  if (!isNonEmptyString(doc.code_version)) errors.push('code_version is required.');
  if (!isPlainObject(doc.model)) errors.push('model summary is required.');

  if (!isPlainObject(doc.review)) {
    errors.push('review hand-off block is required.');
  } else {
    if (!isNonEmptyString(doc.review.token)) errors.push('review.token is required.');
    if (!isNonEmptyString(doc.review.required_role)) errors.push('review.required_role is required.');
    if (!Array.isArray(doc.review.decision_options) || doc.review.decision_options.length === 0) {
      errors.push('review.decision_options must be a non-empty array.');
    } else if (doc.review.decision_options.some((option) => !DECISION_OPTIONS.includes(option))) {
      errors.push('review.decision_options contains an unsupported decision.');
    }
  }

  if (!Array.isArray(doc.cases) || doc.cases.length === 0) {
    errors.push('cases must contain at least one case.');
  } else {
    const seen = new Set();
    doc.cases.forEach((caseItem, index) => {
      const at = `cases[${index}]`;
      if (!isPlainObject(caseItem)) {
        errors.push(`${at} must be an object.`);
        return;
      }
      for (const key of ['case_id', 'claim_id', 'route', 'question_type', 'verdict', 'conclusion_type', 'basis_status']) {
        if (!isNonEmptyString(caseItem[key])) errors.push(`${at}.${key} is required.`);
      }
      if (isNonEmptyString(caseItem.case_id)) {
        if (seen.has(caseItem.case_id)) errors.push(`${at}.case_id is duplicated.`);
        seen.add(caseItem.case_id);
      }
      if (typeof caseItem.human_review_required !== 'boolean') {
        errors.push(`${at}.human_review_required must be boolean.`);
      }
      if (!isPlainObject(caseItem.claim)) errors.push(`${at}.claim snapshot is required.`);
      if (!isPlainObject(caseItem.rule_check)) errors.push(`${at}.rule_check is required.`);
      if (!isPlainObject(caseItem.citation_verification)) {
        errors.push(`${at}.citation_verification is required.`);
      }
      if (!isPlainObject(caseItem.llm_opinion)) errors.push(`${at}.llm_opinion is required.`);
      if (!isPlainObject(caseItem.relationships)) errors.push(`${at}.relationships is required.`);
      else {
        if (!Array.isArray(caseItem.relationships.nodes)) errors.push(`${at}.relationships.nodes must be an array.`);
        if (!Array.isArray(caseItem.relationships.edges)) errors.push(`${at}.relationships.edges must be an array.`);
        if (!Array.isArray(caseItem.relationships.shared_highlights)) {
          errors.push(`${at}.relationships.shared_highlights must be an array.`);
        }
      }
      if (!Array.isArray(caseItem.policy_refs) || !isStringArray(caseItem.policy_refs)) {
        errors.push(`${at}.policy_refs must be an array of strings.`);
      }
      if (!Array.isArray(caseItem.accounting_refs) || !isStringArray(caseItem.accounting_refs)) {
        errors.push(`${at}.accounting_refs must be an array of strings.`);
      }
      if (!Array.isArray(caseItem.audit_refs) || !isStringArray(caseItem.audit_refs)) {
        errors.push(`${at}.audit_refs must be an array of strings.`);
      }
      if (!Array.isArray(caseItem.review_reason_codes) || !isStringArray(caseItem.review_reason_codes)) {
        errors.push(`${at}.review_reason_codes must be an array of strings.`);
      }
      if (!Array.isArray(caseItem.limitations) || !isStringArray(caseItem.limitations)) {
        errors.push(`${at}.limitations must be an array of strings.`);
      }
    });
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Validate a review_decision_v1 document. When auditRun is provided, enforce the
 * controlled-entry rules from story lessons 30/31: run binding, review token,
 * reviewer role, case membership, decision_id idempotency key, and conditional fields.
 */
export function validateDecisionDocument(doc, auditRun = null) {
  const errors = [];
  if (!isPlainObject(doc)) return { ok: false, errors: ['review_decision must be a JSON object.'] };

  if (doc.schema_version !== DECISION_SCHEMA_VERSION) {
    errors.push(`schema_version must be "${DECISION_SCHEMA_VERSION}".`);
  }
  if (!isNonEmptyString(doc.run_id)) errors.push('run_id is required.');
  if (!isNonEmptyString(doc.review_token)) errors.push('review_token is required.');
  if (!isPlainObject(doc.reviewer)) {
    errors.push('reviewer is required.');
  } else {
    if (!isNonEmptyString(doc.reviewer.role)) errors.push('reviewer.role is required.');
    if (!isNonEmptyString(doc.reviewer.display_name)) errors.push('reviewer.display_name is required.');
  }
  if (!Array.isArray(doc.decisions) || doc.decisions.length === 0) {
    errors.push('decisions must contain at least one decision.');
  }

  let caseById = new Map();
  if (auditRun) {
    if (doc.run_id !== auditRun.run_id) errors.push('run_id does not match the imported audit_run.');
    if (doc.review_token !== auditRun.review?.token) {
      errors.push('review_token does not match the paused run. Re-import the audit_run and retry.');
    }
    if (isPlainObject(doc.reviewer) && doc.reviewer.role !== auditRun.review?.required_role) {
      errors.push(`reviewer.role must be "${auditRun.review?.required_role}" for this review gate.`);
    }
    caseById = new Map((auditRun.cases || []).map((item) => [item.case_id, item]));
  }

  const seenIds = new Set();
  (Array.isArray(doc.decisions) ? doc.decisions : []).forEach((decision, index) => {
    const at = `decisions[${index}]`;
    if (!isPlainObject(decision)) {
      errors.push(`${at} must be an object.`);
      return;
    }
    for (const key of ['decision_id', 'case_id', 'decision', 'decided_at']) {
      if (!isNonEmptyString(decision[key])) errors.push(`${at}.${key} is required.`);
    }
    if (isNonEmptyString(decision.decision) && !DECISION_OPTIONS.includes(decision.decision)) {
      errors.push(`${at}.decision must be adopt, reject or request_evidence.`);
    }
    if (decision.note !== undefined && typeof decision.note !== 'string') {
      errors.push(`${at}.note must be a string.`);
    }
    if (decision.evidence_requested !== undefined) {
      if (!Array.isArray(decision.evidence_requested) || !isStringArray(decision.evidence_requested)) {
        errors.push(`${at}.evidence_requested must be an array of strings.`);
      }
    }
    if (isNonEmptyString(decision.decided_at)) {
      const parsed = Date.parse(decision.decided_at);
      if (Number.isNaN(parsed)) errors.push(`${at}.decided_at must be an ISO-8601 timestamp.`);
    }
    if (isNonEmptyString(decision.decision_id)) {
      if (seenIds.has(decision.decision_id)) errors.push(`${at}.decision_id is duplicated in this file.`);
      seenIds.add(decision.decision_id);
    }

    let caseItem = null;
    if (auditRun) {
      if (decision.decision_id !== `${doc.run_id}:${decision.case_id}`) {
        errors.push(`${at}.decision_id must equal "<run_id>:<case_id>".`);
      }
      caseItem = caseById.get(decision.case_id) || null;
      if (!caseItem) errors.push(`${at}.case_id is not in the frozen audit_run.`);
    }

    const note = typeof decision.note === 'string' ? decision.note.trim() : '';
    const evidence = Array.isArray(decision.evidence_requested)
      ? decision.evidence_requested.map((item) => item.trim()).filter(Boolean)
      : [];

    if (decision.decision === 'reject' && !note) errors.push(`${at}.note is required for reject.`);
    if (decision.decision === 'request_evidence') {
      if (!note) errors.push(`${at}.note is required for request_evidence.`);
      if (evidence.length === 0) errors.push(`${at}.evidence_requested must list at least one document.`);
    }
    if (decision.decision === 'adopt' && caseItem) {
      const warnings = warningCodes(caseItem);
      if (warnings.length > 0 && !note) {
        errors.push(`${at}.note is required when adopting a case with warnings (${warnings.join(', ')}).`);
      }
      if (warnings.includes('REDLINE')) {
        const ack = Array.isArray(decision.acknowledged_warnings) ? decision.acknowledged_warnings : [];
        if (!ack.includes('REDLINE')) {
          errors.push(`${at}.acknowledged_warnings must include REDLINE before adopting a red-line case.`);
        }
      }
    }
  });

  return { ok: errors.length === 0, errors };
}