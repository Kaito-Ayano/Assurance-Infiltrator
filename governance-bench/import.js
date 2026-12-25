// GovernanceBench — read-only import and reconciliation of audit_run_v1 + review_decision_v1.
// Course grounding (Xiaozhe Agent Course, Foundations 33 / Story lessons 37, 45, 46):
// - governance is calculated from public run evidence and bound human decisions, not from a slider;
// - the console is read-only: it never calls a model, writes to Sentry, or approves a claim;
// - missing files are allowed (load separately), but mismatched tokens / roles / run_ids fail safely.
// Pure ES module: runs in Node tests and in the browser bundle.

export const AUDIT_SCHEMA_VERSION = 'audit_run_v1';
export const DECISION_SCHEMA_VERSION = 'review_decision_v1';
export const DECISION_OPTIONS = Object.freeze(['adopt', 'reject', 'request_evidence']);

export const FOOTER_BOUNDARY =
  'Synthetic demo data. Pre-audit assistance only. Not a statutory audit opinion, tax confirmation or legal advice.';
export const GOVERNANCE_REFERENCE_NOTE =
  'AI governance references: SR 11-7, BCBS 239, EU AI Act Art.13 — not audit standards.';

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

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
    warnings.push({ code: 'CITATION_UNVERIFIED', message: 'Standard citation verification is not fully supported.' });
  }
  if (caseItem.conflict === true) {
    warnings.push({ code: 'CONFLICT', message: 'Accounting / auditing / policy sources conflict on this case.' });
  }
  return warnings;
}

export function warningCodes(caseItem) {
  return getCaseWarnings(caseItem).map((item) => item.code);
}

export function validateAuditRun(doc) {
  const errors = [];
  if (!isPlainObject(doc)) return { ok: false, errors: ['audit_run must be a JSON object.'] };

  if (doc.schema_version !== AUDIT_SCHEMA_VERSION) errors.push(`schema_version must be "${AUDIT_SCHEMA_VERSION}".`);
  if (!isNonEmptyString(doc.entry)) errors.push('entry is required.');
  if (!isNonEmptyString(doc.run_id)) errors.push('run_id is required.');
  if (!['live', 'mock', 'design'].includes(doc.mode)) errors.push('mode must be "live", "mock" or "design".');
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
  if (doc.sentry !== undefined && !isPlainObject(doc.sentry)) errors.push('sentry must be an object when present.');
  if (doc.summary !== undefined && !isPlainObject(doc.summary)) errors.push('summary must be an object when present.');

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
      if (!isPlainObject(caseItem.citation_verification)) errors.push(`${at}.citation_verification is required.`);
      if (!isPlainObject(caseItem.llm_opinion)) errors.push(`${at}.llm_opinion is required.`);
      if (!isPlainObject(caseItem.relationships)) {
        errors.push(`${at}.relationships is required.`);
      } else {
        if (!Array.isArray(caseItem.relationships.nodes)) errors.push(`${at}.relationships.nodes must be an array.`);
        if (!Array.isArray(caseItem.relationships.edges)) errors.push(`${at}.relationships.edges must be an array.`);
        if (!Array.isArray(caseItem.relationships.shared_highlights)) {
          errors.push(`${at}.relationships.shared_highlights must be an array.`);
        }
      }
      for (const key of ['policy_refs', 'accounting_refs', 'audit_refs', 'review_reason_codes', 'limitations']) {
        if (!Array.isArray(caseItem[key]) || !isStringArray(caseItem[key])) {
          errors.push(`${at}.${key} must be an array of strings.`);
        }
      }
    });
  }
  return { ok: errors.length === 0, errors };
}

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
    if (decision.note !== undefined && typeof decision.note !== 'string') errors.push(`${at}.note must be a string.`);
    if (decision.evidence_requested !== undefined) {
      if (!Array.isArray(decision.evidence_requested) || !isStringArray(decision.evidence_requested)) {
        errors.push(`${at}.evidence_requested must be an array of strings.`);
      }
    }
    if (isNonEmptyString(decision.decided_at) && Number.isNaN(Date.parse(decision.decided_at))) {
      errors.push(`${at}.decided_at must be an ISO-8601 timestamp.`);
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

function canonicalJson(value) {
  return JSON.stringify(value);
}

function canonicalDecision(decision) {
  return JSON.stringify({
    decision_id: decision.decision_id,
    case_id: decision.case_id,
    decision: decision.decision,
    note: (decision.note || '').trim(),
    evidence_requested: Array.isArray(decision.evidence_requested) ? decision.evidence_requested : [],
    decided_at: decision.decided_at || null,
    acknowledged_warnings: Array.isArray(decision.acknowledged_warnings) ? decision.acknowledged_warnings : [],
  });
}

/**
 * Parse the text of an uploaded JSON file. Supports a single audit_run, a single
 * review_decision, an array of either, or a { runs: [], decisions: [] } batch.
 * Returns safe errors without raw payloads or stack traces.
 */
export function parseUploadedDocuments(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, documents: [], errors: ['File is not valid JSON.'] };
  }
  const documents = [];
  const errors = [];
  const visit = (item) => {
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    if (!isPlainObject(item)) {
      errors.push('JSON document must be an object or an array of governance documents.');
      return;
    }
    if (item.schema_version === AUDIT_SCHEMA_VERSION) {
      documents.push({ kind: 'run', doc: item });
      return;
    }
    if (item.schema_version === DECISION_SCHEMA_VERSION) {
      documents.push({ kind: 'decision', doc: item });
      return;
    }
    if (Array.isArray(item.runs) || Array.isArray(item.decisions)) {
      if (Array.isArray(item.runs)) item.runs.forEach(visit);
      if (Array.isArray(item.decisions)) item.decisions.forEach(visit);
      return;
    }
    errors.push('Unsupported schema_version: expected audit_run_v1 or review_decision_v1.');
  };
  visit(raw);
  if (documents.length === 0 && errors.length === 0) errors.push('No governance documents found.');
  return { ok: errors.length === 0, documents, errors };
}

/**
 * Build a reconciled read-only dataset from raw run documents and decision documents.
 * - Every run and decision is validated before use.
 * - Decisions for a run that has not been imported are kept as waiting issues, not counted.
 * - Duplicate identical decisions are ignored; conflicting decision_id values are rejected.
 */
export function buildGovernanceDataset(runDocs = [], decisionDocs = []) {
  const issues = [];
  const runs = [];
  const runById = new Map();

  for (const rawRun of Array.isArray(runDocs) ? runDocs : []) {
    const validation = validateAuditRun(rawRun);
    if (!validation.ok) {
      issues.push({
        code: 'INVALID_RUN',
        severity: 'error',
        message: `Invalid audit_run${isNonEmptyString(rawRun?.run_id) ? ` ${rawRun.run_id}` : ''}: ${validation.errors[0] || 'schema check failed'}`,
        errors: validation.errors,
      });
      continue;
    }
    const existing = runById.get(rawRun.run_id);
    if (existing) {
      if (canonicalJson(existing) !== canonicalJson(rawRun)) {
        issues.push({
          code: 'DUPLICATE_RUN',
          severity: 'error',
          message: `Run ${rawRun.run_id} was imported twice with different content. Keep one frozen run snapshot.`,
        });
      }
      continue;
    }
    const copy = JSON.parse(JSON.stringify(rawRun));
    runs.push(copy);
    runById.set(copy.run_id, copy);
  }

  const decisions = [];
  const decisionByKey = new Map();
  let waitingDecisionDocs = 0;

  for (const rawDoc of Array.isArray(decisionDocs) ? decisionDocs : []) {
    const targetRun = isPlainObject(rawDoc) ? runById.get(rawDoc.run_id) || null : null;
    const validation = validateDecisionDocument(rawDoc, targetRun);
    if (!validation.ok) {
      issues.push({
        code: targetRun ? 'INVALID_DECISION' : 'INVALID_DECISION_SCHEMA',
        severity: 'error',
        message: `Invalid review_decision${isNonEmptyString(rawDoc?.run_id) ? ` for ${rawDoc.run_id}` : ''}: ${validation.errors[0] || 'schema check failed'}`,
        errors: validation.errors,
      });
      continue;
    }
    if (!targetRun) {
      waitingDecisionDocs += 1;
      issues.push({
        code: 'WAITING_FOR_RUN',
        severity: 'waiting',
        message: `Review decisions for ${rawDoc.run_id} are loaded; import the matching audit_run to bind and count them.`,
      });
      continue;
    }

    for (const entry of rawDoc.decisions) {
      const key = entry.decision_id;
      const enriched = {
        ...JSON.parse(JSON.stringify(entry)),
        run_id: rawDoc.run_id,
        review_token: rawDoc.review_token,
        reviewer_role: rawDoc.reviewer.role,
        reviewer_display_name: rawDoc.reviewer.display_name,
      };
      const prior = decisionByKey.get(key);
      if (prior) {
        if (canonicalDecision(prior) !== canonicalDecision(enriched)) {
          issues.push({
            code: 'DECISION_CONFLICT',
            severity: 'error',
            message: `Conflicting decisions for ${key}. Keep one frozen human decision per decision_id.`,
          });
        }
        continue;
      }
      decisionByKey.set(key, enriched);
      decisions.push(enriched);
    }
  }

  const reviewedCaseKeys = Array.from(new Set(decisions.map((item) => `${item.run_id}:${item.case_id}`)));
  return {
    runs,
    decisions,
    reviewedCaseKeys,
    waitingDecisionDocs,
    issues,
  };
}

export function datasetSummary(dataset) {
  const runs = dataset?.runs || [];
  const cases = runs.reduce((sum, run) => sum + (Array.isArray(run.cases) ? run.cases.length : 0), 0);
  return {
    runs: runs.length,
    cases,
    decisions: dataset?.decisions?.length || 0,
    waitingDecisionDocs: dataset?.waitingDecisionDocs || 0,
    issues: dataset?.issues?.length || 0,
  };
}