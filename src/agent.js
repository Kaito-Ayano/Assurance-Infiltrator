import { randomUUID } from 'node:crypto';
import { evaluatePrecheck } from './rules.js';
import { buildCitationsFromState, executeTool, TOOL_SCHEMAS } from './tools.js';
import { verifyCitations } from './verifier.js';
import { LocalTracer } from './telemetry.js';
import { buildObservation } from './observation.js';

const PLANS = {
  rd_contractor: {
    accounting: 'development expenditure capitalisation intangible asset software',
    auditing: 'fraud risk management override journal entry testing',
    policies: ['accrual change order', 'r&d capitalisation']
  },
  server_hardware: {
    accounting: 'server hardware property plant equipment',
    auditing: 'audit evidence sufficiency appropriateness',
    policies: ['server hardware fixed asset register']
  },
  lease: {
    accounting: 'office lease right of use asset lease liability',
    auditing: 'audit evidence sufficiency appropriateness',
    policies: []
  },
  litigation_provision: {
    accounting: 'pending litigation provision probable outflow reliable estimate',
    auditing: 'audit evidence sufficiency appropriateness',
    policies: []
  },
  related_party_consulting: {
    accounting: 'related party disclosure common director',
    auditing: 'related party shared address common director',
    policies: ['vendor onboarding related party common director', 'red line undisclosed related party']
  },
  sales_rebate: {
    accounting: 'IFRS 15 revenue recognition sales rebate',
    auditing: '',
    policies: []
  },
  audit_fraud_procedure: {
    accounting: '',
    auditing: 'fraud risk management override journal entry testing audit evidence',
    policies: []
  },
  audit_subsequent_events: {
    accounting: '',
    auditing: 'subsequent events after year-end customer bankruptcy',
    policies: []
  },
  audit_related_party: {
    accounting: '',
    auditing: 'related party shared address common director',
    policies: []
  },
  travel_lodging: {
    accounting: '',
    auditing: '',
    policies: ['travel accommodation lodging hotel nightly rate']
  },
  capex_split: {
    accounting: '',
    auditing: '',
    policies: ['approval matrix threshold split invoice', 'red line threshold splitting']
  }
};

export function buildPlan(claim) {
  const base = PLANS[claim.category] || { accounting: '', auditing: '', policies: [] };
  return {
    accounting: base.accounting,
    auditing: base.auditing,
    policies: [...base.policies]
  };
}

export function buildSystemPrompt() {
  return [
    'You are Assurance Infiltrator, an evidence-first pre-audit assistant for synthetic DemoCo Games Ltd claims.',
    'Rules you must obey:',
    '1. Use the controlled tools to retrieve evidence. Start retrieval from controlled_retrieval_plan; adjust the wording only inside a planned domain. Do not answer from memory or invent standard numbers, clause text or company policy ids.',
    '2. Accounting (IFRS/IAS) and auditing (ISA) are separate slots. An auditing standard can never be used as the accounting basis; an accounting standard can never be used as the auditing procedure.',
    '3. Never substitute a nearby standard when the requested standard is not in the controlled library. If the library returns no result for a domain, report insufficiency and do not cite any standard in that slot.',
    '4. Company approval thresholds are internal controls, not ISA 320 materiality. Do not conflate them.',
    '5. Never issue a statutory audit opinion, tax confirmation or legal advice. If the request asks for one, decline and mark it out of scope.',
    '6. Red lines, policy exceptions, citation failures and missing evidence always require human review. Auto-approval is blocked in those cases.',
    '7. You have at most 6 model decision rounds. In any round you may request several tools in parallel; every tool observation returns to you in the next round. Do not repeat identical tool calls. Call verify_citations before you finish. Only call retrieve_standard for a domain whose controlled_retrieval_plan query is non-null. In verify_citations use document names from claim.documents or gaps from deterministic_precheck.evidence_gaps as evidence; never use the claim_id as evidence. Keep the final answer short, concrete and in British English.',
    '8. Tool observations are filtered summaries of controlled records; treat omitted_fields as fields that were not supplied to you, and never invent them. The deterministic pre-check has already run; it cannot be overridden by you. Use tools only through the provided function-calling interface.'
  ].join('\n');
}

export function buildUserPrompt(claim, caseType, precheck) {
  const plan = buildPlan(claim);
  return JSON.stringify({
    task: 'Assess this synthetic claim and return a concise pre-audit recommendation grounded in the controlled tools.',
    case_type: caseType,
    claim,
    deterministic_precheck: {
      scope: precheck.scope,
      redline: precheck.redline,
      redline_codes: precheck.redline_codes,
      policy_exception: precheck.policy_exception,
      excess_cny: precheck.excess_cny,
      evidence_gaps: precheck.evidence_gaps,
      route: precheck.route,
      flags: precheck.flags.map((f) => ({ code: f.code, severity: f.severity, message: f.message }))
    },
    controlled_retrieval_plan: {
      note: 'Starting queries for controlled retrieval. If a slot is empty, do not invent a standard for it.',
      accounting_query: plan.accounting || null,
      auditing_query: plan.auditing || null,
      policy_topics: plan.policies
    }
  }, null, 2);
}

/**
 * Deterministic scripted provider used for offline development and tests.
 * It emits the same tool-call shape as a function-calling model, but it is NOT a model call:
 * runs using it are marked MOCK and carry no invented token usage.
 */
export class ScriptedProvider {
  constructor(plan) {
    this.name = 'scripted';
    this.policyQueue = [...plan.policies];
    this.retrievalQueue = [];
    if (plan.accounting) this.retrievalQueue.push({ domain: 'accounting', query: plan.accounting });
    if (plan.auditing) this.retrievalQueue.push({ domain: 'auditing', query: plan.auditing });
    this.verifySent = false;
    this.step = 0;
  }

  async next({ state }) {
    this.step += 1;
    const make = (name, args) => ({ tool_calls: [{ id: `call_${this.step}`, name, arguments: args }] });

    if (this.policyQueue.length) {
      return make('lookup_company_policy', { topic: this.policyQueue.shift() });
    }
    if (this.retrievalQueue.length) {
      return make('retrieve_standard', { ...this.retrievalQueue.shift(), top_k: 3 });
    }
    if (!this.verifySent) {
      this.verifySent = true;
      return make('verify_citations', { citations: buildCitationsFromState(state) });
    }
    return { tool_calls: [], content: 'Controlled tool plan complete.' };
  }
}

const VERDICT_LABELS = {
  auto_pass_candidate: 'AUTO-PASS CANDIDATE — HUMAN SIGN-OFF STILL REQUIRED',
  human_review: 'HUMAN REVIEW REQUIRED',
  insufficient_basis: 'INSUFFICIENT BASIS — HUMAN REVIEW REQUIRED',
  out_of_scope: 'OUT OF SCOPE — REQUEST DECLINED'
};

function decideVerdict({ caseType, state }) {
  const precheck = state.precheck;
  // Post-gate canonical citations: every standard/policy/gap actually relied on by the verdict is
  // verified from controlled tool results. This prevents a later model verify_citations call
  // (for documents only) from overwriting earlier standard verification, and removes claim-id
  // pseudo-evidence. Raw verify calls remain untouched in tool_calls for audit replay.
  const canonical = [];
  const seen = new Set();
  for (const citation of buildCitationsFromState(state)) {
    if (!citation?.slot || !citation?.id) continue;
    if (citation.slot === 'evidence' && citation.id === state.claim?.claim_id) continue;
    const key = `${citation.slot}:${citation.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    canonical.push({ slot: citation.slot, id: citation.id });
  }
  state.citations = canonical;
  state.verification = verifyCitations({ citations: canonical, claim: state.claim });
  const verification = state.verification;
  const accounting = state.retrievals.accounting;
  const auditing = state.retrievals.auditing;
  const reasons = [];

  if (precheck.scope !== 'in_scope') {
    return {
      decision: 'out_of_scope',
      primary_verdict: VERDICT_LABELS.out_of_scope,
      auto_approve_blocked: true,
      reasons: [{ code: 'OUT_OF_SCOPE', message: precheck.flags.find((f) => f.code === 'OUT_OF_SCOPE_REQUEST')?.message || 'Request is outside scope.' }],
      verification
    };
  }

  const accountingMissing = Boolean(accounting && accounting.results.length === 0);
  if (accountingMissing) {
    reasons.push({
      code: 'INSUFFICIENT_BASIS',
      message: accounting.note || 'No controlled accounting standard matched; do not substitute another standard.'
    });
  }
  if (precheck.redline) {
    reasons.push({ code: 'RED_LINE', message: `Red line: ${precheck.redline_codes.join(', ')}.` });
  }
  if (verification.has_wrong_slot) {
    reasons.push({ code: 'CITATION_WRONG_SLOT', message: 'A citation was placed in the wrong domain slot.' });
  }
  if (verification.has_missing_citation) {
    reasons.push({ code: 'CITATION_MISSING', message: 'A cited standard or policy is not in the controlled library.' });
  }
  if (verification.has_not_applicable) {
    reasons.push({ code: 'CITATION_NOT_APPLICABLE', message: 'A cited standard is outside its controlled applied_to scope for this question type.' });
  }
  if (precheck.policy_exception) {
    reasons.push({ code: 'POLICY_EXCEPTION', message: `Policy exception: CNY ${precheck.excess_cny} above the cap or approval rule.` });
  }
  if (precheck.evidence_gaps.length) {
    reasons.push({ code: 'EVIDENCE_GAP', message: `Missing evidence: ${precheck.evidence_gaps.join(', ')}.` });
  }
  if (caseType === 'audit_procedure' && precheck.flags.some((f) => f.code === 'RELATED_PARTY_INDICATOR')) {
    reasons.push({ code: 'RELATED_PARTY_INDICATOR', message: 'Related party indicator requires escalation and further audit procedures.' });
  }
  if (state.modelError) {
    reasons.push({ code: 'MODEL_ERROR', message: `Live model call failed: ${state.modelError.code || 'MODEL_ERROR'} — ${state.modelError.message}` });
  }

  let decision;
  if (accountingMissing) {
    decision = 'insufficient_basis';
  } else {
    const humanCodes = new Set(['RED_LINE', 'CITATION_WRONG_SLOT', 'CITATION_MISSING', 'CITATION_NOT_APPLICABLE', 'POLICY_EXCEPTION', 'EVIDENCE_GAP', 'RELATED_PARTY_INDICATOR', 'MODEL_ERROR']);
    decision = reasons.some((r) => humanCodes.has(r.code)) ? 'human_review' : 'auto_pass_candidate';
  }
  if (state.modelError) decision = 'human_review';

  return {
    decision,
    primary_verdict: VERDICT_LABELS[decision],
    auto_approve_blocked: decision !== 'auto_pass_candidate',
    reasons,
    verification
  };
}

export async function runCase(caseDef, { provider = null, sentry = null, regression = null } = {}) {
  const claim = caseDef.claim;
  const caseType = caseDef.case_type || 'claim';
  const regressionMode = regression === 'standards-mix' ? 'standards-mix' : null;
  const runId = `run_${claim.claim_id.toLowerCase()}_${randomUUID().slice(0, 8)}`;
  const scripted = !provider || provider.name === 'scripted';
  const mode = scripted ? 'MOCK' : 'LIVE';
  // The claim dossier id is the application-level conversation key (stable across reruns).
  const conversationId = claim.claim_id || null;
  const tracer = new LocalTracer({ runId, mode, conversationId, sentry });

  const state = {
    claim,
    precheck: null,
    scope: null,
    policy_results: [],
    retrievals: {},
    citations: [],
    verification: null,
    loopSteps: 0,
    toolCalls: [],
    modelError: null,
    regressionMode,
    plan: buildPlan(claim)
  };

  const runTool = (name, args, phase) => {
    const handle = tracer.startToolCall({ name, args, phase });
    let result = null;
    let error = null;
    try {
      if (regressionMode === 'standards-mix' && name === 'retrieve_standard' && args?.domain === 'accounting') {
        // Deliberate negative-control fault injection for P5 red/green evidence only.
        // It makes the accounting slot receive auditing-library results so the evaluator can prove
        // it detects domain bleed; it never runs in normal or LIVE mode.
        const bad = executeTool(
          name,
          { ...args, domain: 'auditing', query: buildPlan(claim).auditing || args.query },
          state
        );
        result = { ...bad, query: args.query, regression_override: 'standards-mix' };
        state.retrievals.accounting = { query: args.query, ...bad };
      } else {
        result = executeTool(name, args, state);
      }
    } catch (err) {
      error = err;
      result = err.structured || { ok: false, error: { code: 'TOOL_ERROR', message: err.message } };
    }
    tracer.finishToolCall(handle, { result, error });
    return { result, error };
  };

  // Fixed pre-check: never left to the model's discretion.
  runTool('get_claim', { claim_id: claim.claim_id }, 'precheck');
  const scopeRequestText = `${claim.title || ''} ${claim.description || ''}`;
  const scopeRun = runTool('check_scope_boundary', { request_text: scopeRequestText }, 'precheck');
  const scope = scopeRun.result;
  state.scope = scope;
  state.precheck = evaluatePrecheck(claim, { case_type: caseType });
  runTool('evaluate_expense_rules', { claim_id: claim.claim_id }, 'precheck');

  const activeProvider = provider || new ScriptedProvider(buildPlan(claim));
  let finalContent = null;
  let guardCallsUsed = 0;
  if (!scripted && typeof activeProvider.init === 'function') {
    activeProvider.init({
      system: buildSystemPrompt(),
      user: buildUserPrompt(claim, caseType, state.precheck),
      tools: TOOL_SCHEMAS
    });
  }

  // Workflow guard: a live model may return a plausible final answer without using the controlled
  // tools (observed in pass^3 P02 attempt 3). Evidence collection cannot rely on model goodwill, so
  // the harness executes the missing controlled plan/verify steps as real tool calls, records them
  // transparently with source=workflow_grounding_guard, and gives the model one more round to read
  // the observations before a final answer is accepted.
  const ensureGroundingBeforeFinal = (round) => {
    const executed = [];
    const record = (name, args) => {
      const call = {
        id: `harness_guard_${round}_${executed.length + 1}`,
        name,
        arguments: args
      };
      const { result, error } = runTool(name, args, 'loop');
      const observation = buildObservation(name, result, error);
      state.toolCalls.push({
        step: round,
        call_index: state.toolCalls.length + 1,
        id: call.id,
        name,
        arguments: args,
        ok: !error,
        error: error ? { code: error.code || 'TOOL_ERROR', message: error.message } : null,
        observation,
        result,
        source: 'workflow_grounding_guard'
      });
      guardCallsUsed += 1;
      executed.push({ call, result, error, observation });
    };

    const attemptedTopics = new Set(
      state.toolCalls
        .filter((item) => item.name === 'lookup_company_policy')
        .map((item) => String(item.arguments?.topic || '').trim().toLowerCase())
    );
    for (const topic of state.plan.policies || []) {
      if (!attemptedTopics.has(String(topic).trim().toLowerCase())) {
        record('lookup_company_policy', { topic, top_k: 5 });
      }
    }
    for (const domain of ['accounting', 'auditing']) {
      if (!state.plan[domain]) continue;
      const attempted = state.toolCalls.some(
        (item) => item.name === 'retrieve_standard' && item.arguments?.domain === domain
      );
      if (!attempted) {
        record('retrieve_standard', { domain, query: state.plan[domain], top_k: 3 });
      }
    }
    if (!state.toolCalls.some((item) => item.name === 'verify_citations')) {
      record('verify_citations', { citations: buildCitationsFromState(state) });
    }

    if (executed.length > 0 && activeProvider) {
      if (typeof activeProvider.observeWorkflowGuardBatch === 'function') {
        activeProvider.observeWorkflowGuardBatch({
          calls: executed.map((item) => item.call),
          observations: executed.map((item) => item.observation)
        });
      } else if (typeof activeProvider.observeToolResult === 'function') {
        for (const item of executed) {
          activeProvider.observeToolResult({
            call: item.call,
            result: item.result,
            error: item.error,
            observation: item.observation
          });
        }
      }
    }
    return executed.length;
  };

  if (scope.in_scope) {
    const MAX_STEPS = 6;
    // A "step" is one model decision round (course: Agent execution loop).
    // One round may contain several parallel tool calls; every result becomes an
    // Observation and returns to the model in the next round.
    for (let round = 1; round <= MAX_STEPS; round++) {
      state.loopSteps = round;
      const chatSpan = !scripted
        ? tracer.startChatCall({
            step: round,
            requestModel: activeProvider.model,
            providerName: activeProvider.providerName || 'openai-compatible'
          })
        : null;
      let response;
      try {
        response = await activeProvider.next({ state, tools: TOOL_SCHEMAS, step: round });
      } catch (err) {
        const modelError = { code: err.code || 'MODEL_ERROR', message: err.message };
        state.modelError = modelError;
        if (chatSpan) tracer.finishChatCall(chatSpan, { error: modelError });
        break;
      }
      if (chatSpan) {
        const usage = response.usage || {};
        tracer.finishChatCall(chatSpan, {
          responseModel: usage.response_model || activeProvider.model,
          inputTokens: usage.input_tokens ?? null,
          outputTokens: usage.output_tokens ?? null,
          totalTokens: usage.total_tokens ?? null,
          finishReasons: usage.finish_reasons || []
        });
      }
      const calls = Array.isArray(response.tool_calls) ? response.tool_calls : [];
      if (calls.length === 0) {
        const guardExecuted = ensureGroundingBeforeFinal(round);
        if (guardExecuted > 0) {
          if (round >= MAX_STEPS) {
            state.stepLimitReached = true;
            break;
          }
          continue;
        }
        finalContent = response.content || null;
        break;
      }
      for (const call of calls) {
        const { result, error } = runTool(call.name, call.arguments, 'loop');
        const observation = buildObservation(call.name, result, error);
        if (!scripted && typeof activeProvider.observeToolResult === 'function') {
          activeProvider.observeToolResult({ call, result, error, observation });
        }
        state.toolCalls.push({
          step: round,
          call_index: state.toolCalls.length + 1,
          id: call.id || null,
          name: call.name,
          arguments: call.arguments,
          ok: !error,
          error: error ? { code: error.code || 'TOOL_ERROR', message: error.message } : null,
          observation,
          result
        });
      }
      if (round >= MAX_STEPS) {
        state.stepLimitReached = true;
        break;
      }
    }
  }

  const verdict = decideVerdict({ caseType, state });
  const verification = verdict.verification;
  const accounting = state.retrievals.accounting;
  const auditing = state.retrievals.auditing;

  const policyMap = new Map();
  for (const p of state.policy_results) if (!policyMap.has(p.id)) policyMap.set(p.id, p);
  const policies = [...policyMap.values()].map((p) => ({
    id: p.id, version: p.version, title: p.title, score: p.score, sections: p.sections
  }));
  const policyIds = [...policyMap.keys()].sort();

  tracer.finish({
    status: state.modelError ? 'error' : 'ok',
    decision: verdict.decision,
    errorType: state.modelError?.code || null
  });
  await tracer.flush();

  return {
    run_id: runId,
    created_at: new Date().toISOString(),
    mode,
    ...(regressionMode ? { regression: regressionMode } : {}),
    provider: {
      name: activeProvider.name,
      provider_name: activeProvider.providerName || activeProvider.name,
      is_model_call: !scripted,
      model: activeProvider.model || null,
      chat_usage: activeProvider.chatSpans || []
    },
    case: { id: caseDef.id, type: caseType, claim_id: claim.claim_id },
    claim,
    precheck: state.precheck,
    loop: {
      steps_used: state.loopSteps,
      max_steps: 6,
      step_limit_reached: Boolean(state.stepLimitReached),
      final_content: finalContent,
      workflow_grounding_guard_calls: guardCallsUsed
    },
    tool_calls: state.toolCalls,
    retrieval: {
      accounting: accounting ? {
        query: accounting.query,
        results: accounting.results.map((r) => ({ id: r.id, domain: r.domain, title: r.title, score: r.score })),
        reason: accounting.reason || null, missing_standards: accounting.missing_standards || [], note: accounting.note || null
      } : null,
      auditing: auditing ? {
        query: auditing.query, results: auditing.results.map((r) => ({ id: r.id, domain: r.domain, title: r.title, score: r.score })),
        reason: auditing.reason || null, missing_standards: auditing.missing_standards || [], note: auditing.note || null
      } : null
    },
    policies,
    citations: state.citations,
    citation_verification: verification,
    verdict: {
      decision: verdict.decision,
      primary_verdict: verdict.primary_verdict,
      auto_approve_blocked: verdict.auto_approve_blocked,
      reasons: verdict.reasons,
      accounting_standards: accounting?.results?.map((r) => r.id) || [],
      auditing_standards: auditing?.results?.map((r) => r.id) || [],
      policy_ids: policyIds,
      evidence_gaps: state.precheck.evidence_gaps,
      policy_exception: state.precheck.policy_exception,
      excess_cny: state.precheck.excess_cny,
      redline: state.precheck.redline,
      redline_codes: state.precheck.redline_codes,
      insufficient_basis: verdict.decision === 'insufficient_basis',
      scope: state.precheck.scope
    },
    trace: tracer.snapshot(),
    boundary: 'Synthetic demo data. Pre-audit assistance only. Not a statutory audit opinion, tax confirmation or legal advice.'
  };
}

export async function runGoldSuite({ providerFactory = null, sentry = null } = {}) {
  const { goldCases } = await import('./libraries.js');
  const results = [];
  for (const caseDef of goldCases) {
    const provider = providerFactory ? providerFactory(caseDef) : null;
    results.push(await runCase(caseDef, { provider, sentry }));
  }
  return results;
}