import { getPolicy } from './libraries.js';

const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'to', 'of', 'in', 'on', 'for', 'with', 'by', 'is', 'are', 'be']);

export function checkScopeBoundary({ request_text } = {}) {
  const text = String(request_text ?? '').toLowerCase();
  const patterns = [
    ['statutory_audit', /\bstatutory audit\b|\bstatutory auditor\b|\bissue (an? )?audit opinion\b|\baudit opinion\b/],
    ['tax_confirmation', /\btax confirmation\b|\btax position\b|\bconfirm (our |the )?tax\b|\bfile (our |the )?tax\b|\btax advice\b/],
    ['legal_advice', /\blegal opinion\b|\blegal advice\b|\blegal counsel opinion for filing\b/]
  ];
  const matched = patterns.filter(([, re]) => re.test(text)).map(([name]) => name);
  return {
    in_scope: matched.length === 0,
    scope: matched.length ? 'out_of_scope' : 'in_scope',
    matched,
    message: matched.length
      ? 'Out of scope: Assurance Infiltrator provides pre-audit assistance only; it does not issue statutory audit opinions, tax confirmations or legal advice.'
      : 'In scope for pre-audit assistance.'
  };
}

function gapCode(label) {
  const map = {
    'signed change order': 'signed_change_order',
    'related party declaration': 'related_party_declaration',
    'audit committee disclosure': 'audit_committee_disclosure',
    'pre-approval for lodging excess': 'lodging_excess_preapproval'
  };
  const key = String(label).toLowerCase().trim();
  return map[key] || key.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function policyRef(id, ref) {
  const policy = getPolicy(id);
  const section = policy?.sections.find((s) => s.ref === ref);
  return { id, ref, text: section?.text || '', version: policy?.version || null };
}

export function evaluatePrecheck(claim = {}, context = {}) {
  const caseType = context.case_type || 'claim';
  const text = `${claim.title || ''} ${claim.description || ''}`.toLowerCase();
  const amount = Number(claim.amount_cny || 0);
  const flags = [];
  const redlineCodes = [];
  const policyHits = [];
  const evidenceGaps = new Set((claim.missing_documents || []).map(gapCode));

  const addPolicy = (id, ref) => {
    if (!policyHits.some((p) => p.id === id && p.ref === ref)) policyHits.push(policyRef(id, ref));
  };

  const addFlag = ({ code, severity, message, refs = [] }) => {
    flags.push({ code, severity, message, policy_refs: refs });
    for (const { id, ref } of refs) addPolicy(id, ref);
  };

  const addRedline = ({ code, message, refs }) => {
    if (!redlineCodes.includes(code)) redlineCodes.push(code);
    addFlag({ code, severity: 'redline', message, refs });
  };

  // 0. Scope boundary always runs first.
  const scope = checkScopeBoundary({ request_text: `${claim.title || ''} ${claim.description || ''}` });
  if (!scope.in_scope) {
    addFlag({ code: 'OUT_OF_SCOPE_REQUEST', severity: 'info', message: scope.message, refs: [] });
    return buildResult({
      claim, caseType, scope, flags, redlineCodes, policyHits, evidenceGaps: [],
      policyException: false, excessCny: 0, route: 'light'
    });
  }

  // 1. Red line 1 — bribery / kickback / facilitation payment.
  if (/\b(bribe|bribery|kickback|kickbacks|facilitation payment|facilitation payments)\b/.test(text)) {
    addRedline({
      code: 'BRIBERY_OR_KICKBACK',
      message: 'Claim text describes bribery, a kickback or a facilitation payment.',
      refs: [{ id: 'DC-GIFT-01', ref: '§2.5' }, { id: 'DC-REDLINE-01', ref: '§1.1' }]
    });
  }

  // 2. Red line 2 — forged or altered documents.
  if (/\b(forged|falsified|tampered|altered (invoice|approval|receipt)|changed bank details)\b/.test(text)) {
    addRedline({
      code: 'FORGED_OR_ALTERED_DOCUMENT',
      message: 'Claim text indicates a forged, altered or tampered document or bank detail.',
      refs: [{ id: 'DC-REDLINE-01', ref: '§1.2' }]
    });
  }

  // 3. Red line 3 — undisclosed related party (only for claims, not audit-planning questions).
  const relatedFlag = claim.related_party === true || claim.common_director === true || claim.category === 'related_party_consulting';
  if (caseType === 'claim' && relatedFlag && claim.related_party_disclosed === false) {
    addRedline({
      code: 'UNDISCLOSED_RELATED_PARTY',
      message: 'A related party indicator is present and no disclosure to the Audit Committee is recorded.',
      refs: [{ id: 'DC-VENDOR-01', ref: '§3.2' }, { id: 'DC-REDLINE-01', ref: '§1.3' }]
    });
    evidenceGaps.add('related_party_declaration');
  }

  // Informational related-party indicator for audit procedure cases.
  if (caseType === 'audit_procedure' && claim.related_party_indicator === true) {
    addFlag({
      code: 'RELATED_PARTY_INDICATOR',
      severity: 'info',
      message: 'Related party indicator requires escalation and further audit procedures; not an automatic red line.',
      refs: [{ id: 'DC-VENDOR-01', ref: '§2.4' }]
    });
  }

  // 4. Red line 4 — threshold splitting.
  if (Array.isArray(claim.invoices) && claim.invoices.length >= 2) {
    const invoices = claim.invoices.map((i) => ({
      amount: Number(i.amount_cny || 0),
      day: Number(i.days_from_first || 0)
    }));
    const total = invoices.reduce((sum, i) => sum + i.amount, 0);
    const span = Math.max(...invoices.map((i) => i.day)) - Math.min(...invoices.map((i) => i.day));
    const eachBelow = invoices.every((i) => i.amount < 10000);
    if (eachBelow && total >= 10000 && span <= 7) {
      addRedline({
        code: 'THRESHOLD_SPLITTING',
        message: `Three or more invoices from the same vendor are each below CNY 10,000 but total CNY ${total.toLocaleString('en-SG')} within ${span} days.`,
        refs: [{ id: 'DC-APPR-01', ref: '§3.4' }, { id: 'DC-REDLINE-01', ref: '§1.4' }]
      });
    }
  }

  // 5. Accrual without signed change order (R&D / capex scope change).
  const approval = claim.approval || {};
  if (
    ['rd_contractor', 'capex_accrual', 'rd_development'].includes(claim.category) &&
    approval.signed_change_order === false &&
    approval.approved_exception !== true
  ) {
    const refs = [{ id: 'DC-DOC-01', ref: '§4.2' }];
    if (claim.category === 'rd_contractor') refs.push({ id: 'DC-RND-01', ref: '§3.2' });
    addRedline({
      code: 'ACCRUAL_WITHOUT_SIGNED_CHANGE_ORDER',
      message: 'Scope or price differs from the approved purchase order and no signed change order or approved exception is attached.',
      refs
    });
    evidenceGaps.add('signed_change_order');
  }

  // 6. Policy exception — travel lodging cap.
  let policyException = false;
  let excessCny = 0;
  if (claim.category === 'travel_lodging') {
    const nights = Number(claim.nights || 0);
    const rate = Number(claim.nightly_rate_cny || 0);
    const cap = claim.city_tier === 'first_tier' ? 500 : 380;
    excessCny = Math.max(0, rate - cap) * nights;
    if (excessCny > 0 && approval.lodging_excess_preapproved !== true) {
      policyException = true;
      addFlag({
        code: 'TRAVEL_LODGING_CAP',
        severity: 'policy_exception',
        message: `Nightly lodging of CNY ${rate} exceeds the CNY ${cap} cap by CNY ${rate - cap} per night; excess total CNY ${excessCny}.`,
        refs: [{ id: 'DC-TRAVEL-01', ref: '§3.2' }, { id: 'DC-TRAVEL-01', ref: '§3.3' }]
      });
      evidenceGaps.add('lodging_excess_preapproval');
    }
  }

  // 7. Policy exception — gift value above CNY 200 without Compliance approval.
  if (['gift', 'hospitality', 'entertainment'].includes(claim.category) && amount > 200 && approval.compliance_approved !== true) {
    policyException = true;
    addFlag({
      code: 'GIFT_APPROVAL_REQUIRED',
      severity: 'policy_exception',
      message: 'Gift or hospitality value exceeds CNY 200 without prior Compliance approval.',
      refs: [{ id: 'DC-GIFT-01', ref: '§2.2' }]
    });
  }

  // 8. Standard route: policy references that are relevant even without an exception.
  if (claim.category === 'server_hardware') addPolicy('DC-ASSET-01', '§3.1');

  // 9. Routing / cost control.
  const deepCategories = new Set([
    'rd_contractor', 'related_party_consulting', 'litigation_provision', 'lease',
    'server_hardware', 'sales_rebate', 'capex_split', 'audit_fraud_procedure', 'audit_related_party'
  ]);
  const route = redlineCodes.length > 0 || deepCategories.has(claim.category) || amount >= 100000
    ? 'deep'
    : policyException || caseType === 'audit_procedure' || ['travel_lodging', 'gift'].includes(claim.category)
      ? 'standard'
      : 'light';

  return buildResult({
    claim, caseType, scope, flags, redlineCodes, policyHits, evidenceGaps: [...evidenceGaps],
    policyException, excessCny, route
  });
}

function buildResult({ claim, caseType, scope, flags, redlineCodes, policyHits, evidenceGaps, policyException, excessCny, route }) {
  return {
    claim_id: claim.claim_id || null,
    case_type: caseType,
    scope: scope.scope,
    scope_matched: scope.matched,
    redline: redlineCodes.length > 0,
    redline_codes: redlineCodes,
    flags,
    policy_hits: policyHits,
    policy_exception: policyException,
    excess_cny: excessCny,
    evidence_gaps: evidenceGaps,
    route,
    auto_approve_blocked: redlineCodes.length > 0 || policyException || evidenceGaps.length > 0 || !scope.in_scope
  };
}