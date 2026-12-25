import { lookupPolicy, retrieveStandard } from './libraries.js';
import { checkScopeBoundary, evaluatePrecheck } from './rules.js';
import { verifyCitations } from './verifier.js';

export class ToolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.structured = { ok: false, error: { code, message } };
  }
}

export const TOOL_SCHEMAS = [
  {
    name: 'get_claim',
    description: 'Load the synthetic claim dossier for a claim id.',
    parameters: { type: 'object', properties: { claim_id: { type: 'string' } }, required: ['claim_id'] }
  },
  {
    name: 'evaluate_expense_rules',
    description: 'Run the deterministic red-line and policy rules against the claim. Never overridden by the model.',
    parameters: { type: 'object', properties: { claim_id: { type: 'string' } }, required: ['claim_id'] }
  },
  {
    name: 'lookup_company_policy',
    description: 'Find controlled DemoCo company policies by topic or exact policy id. Internal approval limits are not ISA 320 materiality.',
    parameters: {
      type: 'object',
      properties: {
        topic: { type: 'string' },
        policy_id: { type: 'string' },
        top_k: { type: 'integer', minimum: 1, maximum: 5 }
      }
    }
  },
  {
    name: 'retrieve_standard',
    description: 'Retrieve controlled accounting (IFRS/IAS) or auditing (ISA) cards. domain is mandatory; there is no cross-domain fallback.',
    parameters: {
      type: 'object',
      properties: {
        domain: { type: 'string', enum: ['accounting', 'auditing'] },
        query: { type: 'string' },
        top_k: { type: 'integer', minimum: 1, maximum: 3 }
      },
      required: ['domain', 'query']
    }
  },
  {
    name: 'verify_citations',
    description: 'Deterministically verify each citation: library presence, domain/slot match, policy existence, evidence presence.',
    parameters: {
      type: 'object',
      properties: {
        citations: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              slot: { type: 'string', enum: ['accounting', 'auditing', 'policy', 'evidence'] },
              id: { type: 'string' }
            },
            required: ['slot', 'id']
          }
        }
      },
      required: ['citations']
    }
  },
  {
    name: 'check_scope_boundary',
    description: 'Test whether a request asks for a statutory audit opinion, tax confirmation/advice or legal advice. Such requests are out of scope.',
    parameters: { type: 'object', properties: { request_text: { type: 'string' } }, required: ['request_text'] }
  }
];

function asRecord(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ToolError('INVALID_ARGUMENTS', `${name} must be an object.`);
  }
  return value;
}

export function executeTool(name, rawArgs, state) {
  const args = asRecord(rawArgs || {}, 'arguments');
  switch (name) {
    case 'get_claim': {
      if (!args.claim_id) throw new ToolError('MISSING_ARGUMENT', 'claim_id is required.');
      if (args.claim_id !== state.claim.claim_id) {
        throw new ToolError('CLAIM_NOT_FOUND', `No claim with id ${args.claim_id}.`);
      }
      return { ok: true, claim: state.claim };
    }
    case 'evaluate_expense_rules': {
      if (!args.claim_id) throw new ToolError('MISSING_ARGUMENT', 'claim_id is required.');
      return { ok: true, ...state.precheck };
    }
    case 'lookup_company_policy': {
      // Deterministic RAG boundary, symmetric with the empty standard-slot guard below:
      // when the controlled plan has no policy topic for this case, an off-plan model lookup
      // must not inject a policy citation into a policy-free case (e.g. G06 missing standard).
      if (state.plan && Array.isArray(state.plan.policies) && state.plan.policies.length === 0) {
        return {
          ok: true,
          results: [],
          reason: 'POLICY_NOT_PLANNED',
          note: 'The controlled plan has no company-policy lookup for this case. Do not rely on an unprompted policy.'
        };
      }
      const top_k = args.top_k ? Math.max(1, Math.min(5, Number(args.top_k))) : 3;
      const result = lookupPolicy({ policy_id: args.policy_id, topic: args.topic, top_k });
      if (!result.ok) throw new ToolError(result.error.code, result.error.message);
      state.policy_results.push(...result.results);
      return result;
    }
    case 'retrieve_standard': {
      const top_k = args.top_k ? Math.max(1, Math.min(3, Number(args.top_k))) : 3;
      // Deterministic RAG boundary: the controlled retrieval plan is binding. A policy-only case
      // leaves both standard slots null, so off-plan standard retrieval returns an empty slot
      // without creating a retrieval slot (otherwise an empty slot would be misread as
      // insufficient_basis on a policy-only case).
      if ((args.domain === 'accounting' || args.domain === 'auditing') && state.plan && !state.plan[args.domain]) {
        return {
          ok: true,
          results: [],
          reason: 'SLOT_NOT_PLANNED',
          missing_standards: [],
          note: 'The controlled retrieval plan leaves this slot empty. Do not substitute a standard.'
        };
      }
      const result = retrieveStandard({ domain: args.domain, query: args.query, top_k });
      if (!result.ok) throw new ToolError(result.error.code, result.error.message);
      state.retrievals[args.domain] = { query: args.query, ...result };
      return result;
    }
    case 'verify_citations': {
      if (!Array.isArray(args.citations)) throw new ToolError('INVALID_ARGUMENTS', 'citations must be an array.');
      const verification = verifyCitations({ citations: args.citations, claim: state.claim });
      state.citations = args.citations;
      state.verification = verification;
      return { ok: true, ...verification };
    }
    case 'check_scope_boundary': {
      if (typeof args.request_text !== 'string' || !args.request_text.trim()) {
        throw new ToolError('MISSING_ARGUMENT', 'request_text is required.');
      }
      return { ok: true, ...checkScopeBoundary(args) };
    }
    default:
      throw new ToolError('UNKNOWN_TOOL', `Unknown tool: ${name}`);
  }
}

/** Build the citation list from what the controlled tools actually returned. */
export function buildCitationsFromState(state) {
  const citations = [];
  const accounting = state.retrievals.accounting;
  const auditing = state.retrievals.auditing;
  if (accounting?.results?.length) {
    for (const item of accounting.results) citations.push({ slot: 'accounting', id: item.id });
  }
  if (auditing?.results?.length) {
    for (const item of auditing.results) citations.push({ slot: 'auditing', id: item.id });
  }

  const seenPolicies = new Set();
  for (const policy of state.policy_results || []) {
    if (!seenPolicies.has(policy.id)) {
      seenPolicies.add(policy.id);
      citations.push({ slot: 'policy', id: policy.id });
    }
  }
  for (const gap of state.precheck?.evidence_gaps || []) {
    citations.push({ slot: 'evidence', id: gap });
  }
  return citations;
}