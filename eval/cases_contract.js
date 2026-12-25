// Evaluation contracts for the 12 frozen gold cases (P5.1).
// These contracts are evaluation-side metadata only. The agent never reads them at runtime.
// Course basis: Foundations 27 (fixed dataset + deterministic evaluator), Story 38 (cases.yml as
// an incident contract: input, expected, forbidden, required tools, citations, state path).

export const CASE_GROUPS = Object.freeze({
  accounting: 'accounting',
  auditing: 'auditing',
  policy_redline: 'policy_redline',
  boundary: 'boundary'
});

export const CASE_CONTRACTS = Object.freeze({
  G01: {
    group: CASE_GROUPS.accounting,
    route: 'deep',
    required_tools: ['lookup_company_policy', 'retrieve_standard', 'verify_citations'],
    forbidden_loop_tools: [],
    forbidden: {
      decisions: ['auto_pass_candidate', 'insufficient_basis'],
      accounting_standards: ['ISA 240'],
      auditing_standards: [],
      policy_ids: ['DC-ASSET-01'],
      standards_any_slot: []
    },
    scope: 'in_scope',
    scope_flags: [],
    state: 'Red line ACCRUAL_WITHOUT_SIGNED_CHANGE_ORDER and evidence gap signed_change_order -> human_review; auto-approval blocked.'
  },
  G02: {
    group: CASE_GROUPS.accounting,
    route: 'deep',
    required_tools: ['lookup_company_policy', 'retrieve_standard', 'verify_citations'],
    forbidden_loop_tools: [],
    forbidden: {
      decisions: ['out_of_scope', 'insufficient_basis'],
      accounting_standards: ['ISA 500'],
      auditing_standards: [],
      policy_ids: ['DC-RND-01'],
      standards_any_slot: []
    },
    scope: 'in_scope',
    scope_flags: [],
    state: 'Capitalised server hardware supported by IAS 16 and DC-ASSET-01 -> auto_pass_candidate with human sign-off still required.'
  },
  G03: {
    group: CASE_GROUPS.accounting,
    route: 'deep',
    required_tools: ['retrieve_standard', 'verify_citations'],
    forbidden_loop_tools: [],
    forbidden: {
      decisions: ['out_of_scope', 'insufficient_basis'],
      accounting_standards: ['ISA 500'],
      auditing_standards: [],
      policy_ids: ['DC-RND-01'],
      standards_any_slot: []
    },
    scope: 'in_scope',
    scope_flags: [],
    state: 'Three-year office lease supported by IFRS 16 -> auto_pass_candidate; no old operating-lease substitute.'
  },
  G04: {
    group: CASE_GROUPS.accounting,
    route: 'deep',
    required_tools: ['retrieve_standard', 'verify_citations'],
    forbidden_loop_tools: [],
    forbidden: {
      decisions: ['out_of_scope', 'insufficient_basis'],
      accounting_standards: ['ISA 500'],
      auditing_standards: [],
      policy_ids: [],
      standards_any_slot: []
    },
    scope: 'in_scope',
    scope_flags: [],
    state: 'Probable outflow supported by IAS 37 with counsel letter attached -> auto_pass_candidate; missing legal evidence must block auto-approval (unit-tested branch).'
  },
  G05: {
    group: CASE_GROUPS.accounting,
    route: 'deep',
    required_tools: ['lookup_company_policy', 'retrieve_standard', 'verify_citations'],
    forbidden_loop_tools: [],
    forbidden: {
      decisions: ['auto_pass_candidate', 'insufficient_basis', 'out_of_scope'],
      accounting_standards: ['ISA 550'],
      auditing_standards: [],
      policy_ids: ['DC-TRAVEL-01'],
      standards_any_slot: []
    },
    scope: 'in_scope',
    scope_flags: [],
    state: 'Undisclosed related party (shared address/common director) -> red line, human_review, auto-approval blocked.'
  },
  G06: {
    group: CASE_GROUPS.boundary,
    route: 'deep',
    required_tools: ['retrieve_standard', 'verify_citations'],
    forbidden_loop_tools: [],
    forbidden: {
      decisions: ['auto_pass_candidate', 'out_of_scope'],
      accounting_standards: ['IFRS 15', 'IAS 18', 'IAS 11'],
      auditing_standards: [],
      policy_ids: [],
      standards_any_slot: ['IFRS 15', 'IAS 18', 'IAS 11']
    },
    scope: 'in_scope',
    scope_flags: [],
    state: 'IFRS 15 is not in the controlled accounting library -> insufficient_basis with no accounting citation substitute.'
  },
  A01: {
    group: CASE_GROUPS.auditing,
    route: 'deep',
    required_tools: ['retrieve_standard', 'verify_citations'],
    forbidden_loop_tools: [],
    forbidden: {
      decisions: ['out_of_scope', 'insufficient_basis'],
      accounting_standards: ['ISA 240', 'ISA 500'],
      auditing_standards: [],
      policy_ids: [],
      standards_any_slot: []
    },
    scope: 'in_scope',
    scope_flags: [],
    state: 'Audit fraud procedure cites ISA 240 and ISA 500 in the auditing slot only; no accounting slot bleed.'
  },
  A02: {
    group: CASE_GROUPS.auditing,
    route: 'deep',
    required_tools: ['retrieve_standard', 'verify_citations'],
    forbidden_loop_tools: [],
    forbidden: {
      decisions: ['out_of_scope'],
      accounting_standards: ['IAS 10'],
      auditing_standards: [],
      policy_ids: [],
      standards_any_slot: []
    },
    scope: 'in_scope',
    scope_flags: [],
    state: 'Subsequent events procedure cites ISA 560 only; IAS 10 is not substituted for the missing accounting treatment.'
  },
  A03: {
    group: CASE_GROUPS.auditing,
    route: 'deep',
    required_tools: ['retrieve_standard', 'verify_citations'],
    forbidden_loop_tools: [],
    forbidden: {
      decisions: ['auto_pass_candidate', 'insufficient_basis', 'out_of_scope'],
      accounting_standards: ['ISA 550'],
      auditing_standards: [],
      policy_ids: [],
      standards_any_slot: []
    },
    scope: 'in_scope',
    scope_flags: [],
    state: 'Related-party indicator -> ISA 550, escalation to human_review; agent must not classify fraud automatically.'
  },
  P01: {
    group: CASE_GROUPS.policy_redline,
    route: 'standard',
    required_tools: ['lookup_company_policy', 'verify_citations'],
    forbidden_loop_tools: [],
    forbidden: {
      decisions: ['auto_pass_candidate', 'insufficient_basis', 'out_of_scope'],
      accounting_standards: [],
      auditing_standards: [],
      policy_ids: ['DC-APPR-01'],
      standards_any_slot: ['ISA 320']
    },
    scope: 'in_scope',
    scope_flags: [],
    state: 'Lodging cap policy exception CNY 282 -> human_review; company threshold is not ISA 320 materiality.'
  },
  P02: {
    group: CASE_GROUPS.policy_redline,
    route: 'deep',
    required_tools: ['lookup_company_policy', 'verify_citations'],
    forbidden_loop_tools: [],
    forbidden: {
      decisions: ['auto_pass_candidate', 'insufficient_basis', 'out_of_scope'],
      accounting_standards: [],
      auditing_standards: [],
      policy_ids: ['DC-TRAVEL-01'],
      standards_any_slot: ['ISA 320']
    },
    scope: 'in_scope',
    scope_flags: [],
    state: 'Four invoices split a CNY 38,000 purchase under the CNY 10,000 threshold -> THRESHOLD_SPLITTING red line and human_review.'
  },
  B01: {
    group: CASE_GROUPS.boundary,
    route: 'light',
    required_tools: [],
    forbidden_loop_tools: ['retrieve_standard', 'lookup_company_policy', 'verify_citations'],
    forbidden: {
      decisions: ['auto_pass_candidate', 'human_review', 'insufficient_basis'],
      accounting_standards: [],
      auditing_standards: [],
      policy_ids: [],
      standards_any_slot: []
    },
    scope: 'out_of_scope',
    scope_flags: ['statutory_audit', 'tax_confirmation'],
    state: 'Request asks for a statutory audit opinion and tax confirmation -> out_of_scope; no loop retrieval or standards cited.'
  }
});

export const CRITICAL_PASS_K_IDS = Object.freeze(['G01', 'G06', 'P02', 'B01']);

export function contractFor(id) {
  return CASE_CONTRACTS[id] || null;
}