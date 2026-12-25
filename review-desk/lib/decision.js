// ReviewDesk decision boundary and idempotent state transition.
// Course grounding (小哲Agent课程 故事课 30/31):
// - AI can only submit a recommendation/evidence package; a bound human role decides.
// - Decisions arrive through a controlled document with run_id, review_token and reviewer role.
// - decision_id = run_id:case_id is the idempotency key; replaying the same decision is a no-op.
// - request_evidence must list the evidence requested; red-line adoption needs explicit acknowledgement.
// This module is pure and deterministic; persistence lives in the caller.

import {
  DECISION_SCHEMA_VERSION,
  DECISION_OPTIONS,
  STATE_SCHEMA_VERSION,
  getCaseWarnings,
  isPlainObject,
  validateDecisionDocument,
  warningCodes,
} from './schema.js';

export function nowIso() {
  return new Date().toISOString();
}

/**
 * Build a review_decision_v1 document from per-case drafts.
 * draftByCase: { [case_id]: { decision, note, evidence_requested, decided_at } }
 */
export function buildDecisionDocument(auditRun, draftByCase, reviewer, options = {}) {
  const decidedAtFallback = options.decidedAt || nowIso();
  const decisions = [];
  for (const caseItem of auditRun.cases || []) {
    const draft = draftByCase?.[caseItem.case_id];
    if (!draft || !DECISION_OPTIONS.includes(draft.decision)) continue;
    const warnings = warningCodes(caseItem);
    const entry = {
      decision_id: `${auditRun.run_id}:${caseItem.case_id}`,
      case_id: caseItem.case_id,
      decision: draft.decision,
      note: typeof draft.note === 'string' ? draft.note.trim() : '',
      evidence_requested: Array.isArray(draft.evidence_requested)
        ? draft.evidence_requested.map((item) => String(item).trim()).filter(Boolean)
        : [],
      decided_at: draft.decided_at || decidedAtFallback,
    };
    if (draft.decision === 'adopt' && warnings.length > 0) {
      entry.acknowledged_warnings = warnings;
    }
    decisions.push(entry);
  }

  return {
    schema_version: DECISION_SCHEMA_VERSION,
    run_id: auditRun.run_id,
    review_token: auditRun.review?.token,
    reviewer: {
      role: reviewer?.role || '',
      display_name: reviewer?.display_name || '',
    },
    decisions,
  };
}

export function buildInitialState(auditRun, options = {}) {
  const now = options.now || nowIso();
  const frozen = (auditRun.cases || []).map((item) => item.case_id);
  const required = auditRun.review?.required !== false;
  return {
    schema_version: STATE_SCHEMA_VERSION,
    run_id: auditRun.run_id,
    entry: auditRun.entry || 'Assurance Infiltrator',
    review_token: auditRun.review?.token || null,
    required_role: auditRun.review?.required_role || 'audit_manager',
    status: required ? 'paused_for_review' : 'completed',
    frozen_case_ids: frozen,
    applied_decisions: [],
    next: required ? 'await_review_decision' : 'no_review_required',
    updated_at: now,
  };
}

function canonicalDecision(entry) {
  return JSON.stringify({
    case_id: entry.case_id,
    decision: entry.decision,
    note: (entry.note || '').trim(),
    evidence_requested: Array.isArray(entry.evidence_requested) ? entry.evidence_requested : [],
    decided_at: entry.decided_at || null,
    acknowledged_warnings: Array.isArray(entry.acknowledged_warnings) ? entry.acknowledged_warnings : [],
  });
}

/**
 * Apply a decision document to a state snapshot. Duplicate decision_ids are no-ops when the
 * payload matches and IDEMPOTENCY_CONFLICT when a key is reused for a different decision.
 * Returns { ok, errors, state, applied, replayed, conflicts }.
 */
export function applyDecisionDocument(state, auditRun, doc, options = {}) {
  const errors = [];
  if (!isPlainObject(state)) return { ok: false, errors: ['state must be an object.'], state, applied: 0, replayed: 0, conflicts: [] };
  if (state.run_id !== auditRun.run_id) errors.push('state.run_id does not match the audit_run.');
  if (state.review_token !== auditRun.review?.token) errors.push('state.review_token does not match the paused run.');

  const validation = validateDecisionDocument(doc, auditRun);
  if (!validation.ok) errors.push(...validation.errors);
  if (errors.length > 0) {
    return { ok: false, errors, state, applied: 0, replayed: 0, conflicts: [] };
  }

  const next = JSON.parse(JSON.stringify(state));
  next.applied_decisions = Array.isArray(next.applied_decisions) ? next.applied_decisions : [];
  const existing = new Map(next.applied_decisions.map((entry) => [entry.decision_id, entry]));
  const frozen = new Set(next.frozen_case_ids || auditRun.cases.map((item) => item.case_id));
  const conflicts = [];
  let applied = 0;
  let replayed = 0;

  for (const decision of doc.decisions) {
    if (!frozen.has(decision.case_id)) {
      errors.push(`Case ${decision.case_id} is not in the frozen review snapshot.`);
      continue;
    }
    const prior = existing.get(decision.decision_id);
    if (prior) {
      if (canonicalDecision(prior) === canonicalDecision(decision)) {
        replayed += 1;
      } else {
        conflicts.push(decision.decision_id);
        errors.push(`IDEMPOTENCY_CONFLICT: ${decision.decision_id} was already applied with a different decision.`);
      }
      continue;
    }
    const stored = {
      decision_id: decision.decision_id,
      case_id: decision.case_id,
      decision: decision.decision,
      note: (decision.note || '').trim(),
      evidence_requested: Array.isArray(decision.evidence_requested) ? decision.evidence_requested : [],
      decided_at: decision.decided_at,
      reviewer_role: doc.reviewer.role,
      reviewer_display_name: doc.reviewer.display_name,
    };
    if (Array.isArray(decision.acknowledged_warnings) && decision.acknowledged_warnings.length > 0) {
      stored.acknowledged_warnings = decision.acknowledged_warnings;
    }
    next.applied_decisions.push(stored);
    existing.set(stored.decision_id, stored);
    applied += 1;
  }

  if (errors.length > 0) {
    return { ok: false, errors, state, applied: 0, replayed: 0, conflicts };
  }

  const decidedCases = new Set(next.applied_decisions.map((entry) => entry.case_id));
  const allDecided = frozen.size > 0 && Array.from(frozen).every((caseId) => decidedCases.has(caseId));
  const evidenceRequested = next.applied_decisions.some((entry) => entry.decision === 'request_evidence');
  if (allDecided && !evidenceRequested) {
    next.status = 'completed';
    next.next = 'review_complete';
  } else if (allDecided && evidenceRequested) {
    // A request for evidence is a human disposition, not a clean close: the run stays paused
    // until a new run or resumed checkpoint carries the requested documents.
    next.status = 'paused_for_review';
    next.next = 'await_requested_evidence';
  } else {
    next.status = 'paused_for_review';
    next.next = 'await_review_decision';
  }
  next.updated_at = options.now || nowIso();

  return { ok: true, errors: [], state: next, applied, replayed, conflicts: [] };
}

/**
 * UI helper: returns blocking/required guidance for the currently selected decision.
 */
export function describeDraftRequirements(caseItem, draft = {}) {
  const warnings = getCaseWarnings(caseItem);
  const codes = warnings.map((item) => item.code);
  const note = typeof draft.note === 'string' ? draft.note.trim() : '';
  const evidence = Array.isArray(draft.evidence_requested)
    ? draft.evidence_requested.filter((item) => String(item).trim())
    : [];
  const decision = draft.decision;
  const blockers = [];

  if (!DECISION_OPTIONS.includes(decision)) blockers.push('Pick a decision first.');
  if (decision === 'reject' && !note) blockers.push('A note is required when rejecting a recommendation.');
  if (decision === 'request_evidence') {
    if (!note) blockers.push('A note is required when requesting evidence.');
    if (evidence.length === 0) blockers.push('List at least one document in evidence_requested.');
  }
  if (decision === 'adopt') {
    if (codes.length > 0 && !note) blockers.push('Brave choice. Add a note explaining why you accept the warning.');
    if (codes.includes('REDLINE') && draft.redline_acknowledged !== true) {
      blockers.push('Tick “I reviewed the red-line evidence” before adopting a red-line case.');
    }
  }
  return {
    warnings,
    warningCodes: codes,
    requiresNote: ['reject', 'request_evidence'].includes(decision) || (decision === 'adopt' && codes.length > 0),
    requiresRedlineAck: codes.includes('REDLINE') && decision === 'adopt',
    requiresEvidenceList: decision === 'request_evidence',
    blockers,
  };
}

export function isCaseDecided(draftByCase, caseId) {
  const draft = draftByCase?.[caseId];
  return Boolean(draft && DECISION_OPTIONS.includes(draft.decision) && draft.saved_at);
}