import { getPolicy, getStandard, normalise } from './libraries.js';

/**
 * Deterministic citation verifier. It checks:
 *  - the cited id exists in the controlled library;
 *  - the cited domain matches the slot (accounting vs auditing — never cross-slot);
 *  - the cited standard is applicable to the claim's question type (applied_to);
 *  - policy ids exist;
 *  - evidence ids are listed in the claim's documents and not in missing_documents.
 * It does not claim to prove semantic entailment; the prompt forbids overstating a paraphrase.
 */

// Map a claim category (or explicit question_type) to the controlled topic vocabulary used by
// data/standards.json -> applied_to. A standard that does not cover any of these topics is
// flagged NOT_APPLICABLE rather than silently accepted as a valid citation.
export const CATEGORY_TOPICS = Object.freeze({
  rd_contractor: ['development_cost', 'intangible_assets', 'fraud_risk', 'audit_evidence'],
  server_hardware: ['property_plant_equipment', 'ppe', 'audit_evidence'],
  lease: ['lease', 'right_of_use_asset', 'audit_evidence'],
  litigation_provision: ['provision', 'contingent_liability', 'pending_litigation', 'audit_evidence'],
  related_party_consulting: ['related_party', 'related_party_disclosure', 'related_party_procedures', 'audit_evidence', 'audit_documentation'],
  sales_rebate: ['revenue_recognition', 'customer_contract', 'rebate', 'audit_evidence', 'audit_documentation'],
  audit_fraud_procedure: ['fraud_risk', 'management_override', 'audit_evidence', 'audit_documentation'],
  audit_subsequent_events: ['subsequent_events', 'audit_evidence', 'audit_documentation'],
  audit_related_party: ['related_party', 'related_party_procedures', 'related_party_indicators', 'audit_evidence', 'audit_documentation'],
  travel_lodging: ['travel_lodging', 'policy_exception'],
  capex_split: ['capex_split', 'policy_exception', 'audit_evidence'],
  out_of_scope_request: ['scope_boundary']
});

export function topicsForClaim(claim = {}) {
  const raw = claim.question_type || claim.category;
  if (!raw) return null;
  const key = String(raw).trim();
  if (!key) return null;
  const mapped = CATEGORY_TOPICS[key] || [key];
  return [...new Set([key, ...mapped])];
}

export function verifyCitations({ citations = [], claim = {} } = {}) {
  const missing = new Set((claim.missing_documents || []).map((d) => normalise(d).replace(/\s+/g, '_')));
  const documents = new Set((claim.documents || []).map((d) => normalise(d).replace(/\s+/g, '_')));
  const topics = topicsForClaim(claim);
  const topicSet = new Set(topics || []);

  const results = citations.map((citation) => {
    const slot = citation.slot;
    const id = citation.id;

    if (slot === 'accounting' || slot === 'auditing') {
      const std = getStandard(id);
      if (!std) {
        return { slot, id, status: 'MISSING', detail: 'Not found in the controlled standards library; do not substitute another standard.' };
      }
      if (std.domain !== slot) {
        return {
          slot, id, status: 'WRONG_SLOT',
          detail: `${std.id} is a ${std.domain} standard and cannot be cited as ${slot} basis.`
        };
      }
      if (topicSet.size && Array.isArray(std.applied_to) && std.applied_to.length) {
        const applicable = std.applied_to.some((topic) => topicSet.has(topic));
        if (!applicable) {
          return {
            slot, id, status: 'NOT_APPLICABLE', title: std.title,
            detail: `${std.id} is not applicable to question type ${claim.question_type || claim.category}; applied_to: ${std.applied_to.join(', ')}.`
          };
        }
      }
      return {
        slot, id, status: 'SUPPORTED', title: std.title,
        detail: `${std.id} exists in the ${slot} library and covers ${topics ? topics[0] : 'the claim'}; proposition must stay within the paraphrase.`,
        applied_to: std.applied_to || []
      };
    }

    if (slot === 'policy') {
      const policy = getPolicy(id);
      if (!policy) return { slot, id, status: 'MISSING', detail: 'Company policy id not found.' };
      return { slot, id, status: 'EXISTS', title: policy.title, detail: `Company policy ${policy.id} v${policy.version}.` };
    }

    if (slot === 'evidence') {
      const key = normalise(id).replace(/\s+/g, '_');
      if (missing.has(key) || (!documents.has(key) && key.includes('change_order'))) {
        return { slot, id, status: 'MISSING', detail: 'Evidence is listed as missing or is not attached.' };
      }
      if (documents.has(key)) return { slot, id, status: 'EXISTS', detail: 'Document is listed in the claim dossier.' };
      return { slot, id, status: 'MISSING', detail: 'Evidence is not listed in the claim dossier.' };
    }

    return { slot, id, status: 'INVALID_SLOT', detail: `Unknown citation slot: ${slot}` };
  });

  const hasWrongSlot = results.some((r) => r.status === 'WRONG_SLOT');
  const hasMissingCitation = results.some((r) => r.status === 'MISSING' && r.slot !== 'evidence');
  const hasMissingEvidence = results.some((r) => r.status === 'MISSING' && r.slot === 'evidence');
  const hasNotApplicable = results.some((r) => r.status === 'NOT_APPLICABLE');
  return {
    results,
    checked_question_type: claim.question_type || claim.category || null,
    checked_topics: topics || [],
    all_standard_citations_verified: !hasWrongSlot && !hasMissingCitation && !hasNotApplicable,
    has_wrong_slot: hasWrongSlot,
    has_missing_citation: hasMissingCitation,
    has_not_applicable: hasNotApplicable,
    has_missing_evidence: hasMissingEvidence
  };
}