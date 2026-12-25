import test from 'node:test';
import assert from 'node:assert/strict';
import { runCase } from '../src/agent.js';
import { goldCases } from '../src/libraries.js';
import { OpenAICompatibleProvider, ProviderError, repairJsonText, safeParseArguments } from '../src/provider.js';

const g01 = goldCases.find((c) => c.id === 'G01');

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function completion({ content = null, toolCalls = [], prompt = 100, completionTokens = 20, total = prompt + completionTokens, model = 'live-model-2026' }) {
  return {
    model,
    choices: [{
      finish_reason: toolCalls.length ? 'tool_calls' : 'stop',
      message: {
        role: 'assistant',
        content,
        ...(toolCalls.length ? {
          tool_calls: toolCalls.map((tc, i) => ({
            id: tc.id || `call_${i + 1}`,
            type: 'function',
            function: { name: tc.name, arguments: JSON.stringify(tc.arguments) }
          }))
        } : {})
      }
    }],
    usage: { prompt_tokens: prompt, completion_tokens: completionTokens, total_tokens: total }
  };
}

test('live OpenAI-compatible loop records chat spans and token usage, and keeps domain slots separate', async () => {
  const requests = [];
  const queue = [
    completion({ toolCalls: [{ name: 'retrieve_standard', arguments: { domain: 'accounting', query: 'development expenditure capitalisation intangible asset software' } }], prompt: 100, completionTokens: 20, total: 120 }),
    completion({ toolCalls: [{ name: 'retrieve_standard', arguments: { domain: 'auditing', query: 'fraud risk management override journal entry testing' } }], prompt: 120, completionTokens: 25, total: 145 }),
    completion({ toolCalls: [{ name: 'verify_citations', arguments: { citations: [{ slot: 'accounting', id: 'IAS 38' }, { slot: 'auditing', id: 'ISA 240' }] } }], prompt: 150, completionTokens: 30, total: 180 }),
    completion({ content: 'Human review required: red line and missing signed change order. IAS 38 supports the capitalisation criteria; ISA 240 is auditing procedure only.', prompt: 180, completionTokens: 15, total: 195 }),
    completion({ content: 'Human review required after the harness grounded the missing company policies.', prompt: 200, completionTokens: 10, total: 210 })
  ];
  const fetchImpl = async (url, options) => {
    requests.push({ url, headers: options.headers, body: JSON.parse(options.body) });
    const next = queue.shift();
    if (!next) throw new Error('unexpected extra model call');
    return jsonResponse(next);
  };
  const provider = new OpenAICompatibleProvider({
    baseUrl: 'https://llm.example.test/v1/', apiKey: 'test-key', model: 'live-model-2026', fetchImpl
  });

  const result = await runCase(g01, { provider });
  assert.equal(result.mode, 'LIVE');
  assert.equal(result.provider.name, 'openai-compatible');
  assert.equal(result.provider.is_model_call, true);
  assert.equal(result.provider.model, 'live-model-2026');
  assert.equal(result.provider.chat_usage.length, 5);
  assert.equal(result.verdict.decision, 'human_review');
  assert.deepEqual(result.verdict.accounting_standards, ['IAS 38']);
  assert.deepEqual(result.verdict.auditing_standards, ['ISA 240']);
  assert.deepEqual(result.verdict.policy_ids, ['DC-DOC-01', 'DC-RND-01']);
  assert.equal(result.tool_calls.filter((call) => call.source === 'workflow_grounding_guard').length, 2);
  assert.equal(result.citation_verification.all_standard_citations_verified, true);
  assert.equal(result.citation_verification.has_wrong_slot, false);

  const chatSpans = result.trace.spans.filter((s) => s.op === 'gen_ai.chat');
  assert.equal(chatSpans.length, 5);
  const inputSum = chatSpans.reduce((sum, s) => sum + s.attributes['gen_ai.usage.input_tokens'], 0);
  const outputSum = chatSpans.reduce((sum, s) => sum + s.attributes['gen_ai.usage.output_tokens'], 0);
  const totalSum = chatSpans.reduce((sum, s) => sum + s.attributes['gen_ai.usage.total_tokens'], 0);
  assert.equal(inputSum, 750);
  assert.equal(outputSum, 100);
  assert.equal(totalSum, 850);
  assert.ok(result.trace.spans.some((s) => s.op === 'gen_ai.execute_tool' && s.attributes['gen_ai.tool.name'] === 'verify_citations'));
  assert.equal(requests[0].url, 'https://llm.example.test/v1/chat/completions');
  assert.equal(requests[0].headers.Authorization, 'Bearer test-key');
  assert.equal(requests[0].body.messages[0].role, 'system');
  assert.equal(requests[0].body.messages[1].role, 'user');
  assert.ok(requests[1].body.messages.some((m) => m.role === 'tool' && m.tool_call_id === 'call_1'));
  assert.match(requests[0].body.messages[0].content, /Accounting \(IFRS\/IAS\) and auditing \(ISA\) are separate slots/);
  const initialPrompt = JSON.parse(requests[0].body.messages[1].content);
  assert.equal(initialPrompt.controlled_retrieval_plan.accounting_query, 'development expenditure capitalisation intangible asset software');
  assert.equal(initialPrompt.controlled_retrieval_plan.auditing_query, 'fraud risk management override journal entry testing');
});

test('live provider failure is surfaced as MODEL_ERROR and blocks auto-pass', async () => {
  const fetchImpl = async () => jsonResponse({ error: 'upstream unavailable' }, 503);
  const provider = new OpenAICompatibleProvider({
    baseUrl: 'https://llm.example.test/v1', apiKey: 'test-key', model: 'live-model-2026', fetchImpl
  });
  const result = await runCase(g01, { provider });
  assert.equal(result.mode, 'LIVE');
  assert.equal(result.verdict.decision, 'human_review');
  assert.equal(result.verdict.auto_approve_blocked, true);
  assert.ok(result.verdict.reasons.some((r) => r.code === 'MODEL_ERROR'));
  assert.equal(result.trace.spans.find((s) => s.op === 'gen_ai.invoke_agent').status, 'error');
  assert.equal(result.citation_verification.all_standard_citations_verified, true);
});

test('workflow guard and post-gate verify citations even if the live model forgets verify_citations', async () => {
  const queue = [
    completion({ toolCalls: [{ name: 'retrieve_standard', arguments: { domain: 'accounting', query: 'development expenditure capitalisation intangible asset software' } }] }),
    completion({ content: 'Draft answer without calling verify_citations.' }),
    completion({ content: 'Human review required after the guard verified the controlled citations.' })
  ];
  const provider = new OpenAICompatibleProvider({
    baseUrl: 'https://llm.example.test/v1', apiKey: 'test-key', model: 'live-model-2026',
    fetchImpl: async () => jsonResponse(queue.shift())
  });
  const result = await runCase(g01, { provider });
  assert.equal(result.verdict.decision, 'human_review');
  assert.deepEqual(result.verdict.accounting_standards, ['IAS 38']);
  assert.equal(result.citation_verification.all_standard_citations_verified, true);
  assert.equal(result.citation_verification.has_missing_evidence, true);
  assert.equal(
    result.tool_calls.some((c) => c.name === 'verify_citations' && c.source === 'workflow_grounding_guard'),
    true
  );
});

test('provider refuses to pretend usage exists when upstream omits it', async () => {
  const provider = new OpenAICompatibleProvider({
    baseUrl: 'https://llm.example.test/v1', apiKey: 'test-key', model: 'live-model-2026',
    fetchImpl: async () => jsonResponse({
      model: 'live-model-2026',
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'done' } }]
    })
  });
  provider.init({ system: 's', user: 'u', tools: [] });
  const response = await provider.next({ state: {}, step: 1 });
  assert.equal(response.usage.input_tokens, null);
  assert.equal(response.usage.output_tokens, null);
  assert.equal(response.usage.total_tokens, null);
  assert.equal(response.usage.usage_present, false);
});

test('parallel tool calls in one model round all run and their Observations return before the final answer', async () => {
  const requests = [];
  const queue = [
    completion({
      toolCalls: [
        { id: 'call_claim', name: 'get_claim', arguments: { claim_id: 'EXP-0001' } },
        { id: 'call_rules', name: 'evaluate_expense_rules', arguments: { claim_id: 'EXP-0001' } },
        { id: 'call_acct', name: 'retrieve_standard', arguments: { domain: 'accounting', query: 'development expenditure capitalisation intangible asset software' } },
        { id: 'call_audit', name: 'retrieve_standard', arguments: { domain: 'auditing', query: 'fraud risk management override journal entry testing' } },
        { id: 'call_policy', name: 'lookup_company_policy', arguments: { topic: 'accrual change order' } },
        { id: 'call_policy_rd', name: 'lookup_company_policy', arguments: { topic: 'r&d capitalisation' } }
      ],
      prompt: 200, completionTokens: 80, total: 280
    }),
    completion({
      toolCalls: [{
        id: 'call_verify',
        name: 'verify_citations',
        arguments: { citations: [{ slot: 'accounting', id: 'IAS 38' }, { slot: 'auditing', id: 'ISA 240' }] }
      }],
      prompt: 300, completionTokens: 40, total: 340
    }),
    completion({
      content: 'Human review required: red line and missing signed change order. IAS 38 supports the capitalisation criteria; ISA 240 is auditing procedure only.',
      prompt: 350, completionTokens: 30, total: 380
    })
  ];
  const fetchImpl = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return jsonResponse(queue.shift());
  };
  const provider = new OpenAICompatibleProvider({
    baseUrl: 'https://llm.example.test/v1', apiKey: 'test-key', model: 'live-model-2026', fetchImpl
  });

  const result = await runCase(g01, { provider });
  assert.equal(result.provider.chat_usage.length, 3);
  assert.equal(result.loop.steps_used, 3, 'three model decision rounds, not six tool-call steps');
  assert.equal(result.loop.max_steps, 6);
  assert.equal(result.loop.step_limit_reached, false);
  assert.match(result.loop.final_content, /Human review required/);
  assert.equal(result.tool_calls.length, 7);
  assert.ok(result.tool_calls.every((call) => call.ok));

  const secondRequestMessages = requests[1].body.messages;
  const firstRoundTools = secondRequestMessages.filter((m) => m.role === 'tool');
  assert.equal(firstRoundTools.length, 6, 'all six parallel tool Observations must return to the model');
  assert.deepEqual(firstRoundTools.map((m) => m.tool_call_id), ['call_claim', 'call_rules', 'call_acct', 'call_audit', 'call_policy', 'call_policy_rd']);
  for (const message of firstRoundTools) {
    const observation = JSON.parse(message.content);
    assert.ok(observation.summary);
    assert.ok(observation.facts);
    assert.ok(Array.isArray(observation.omitted_fields));
    assert.equal(typeof observation.next_action, 'string');
  }
  const claimObservation = JSON.parse(firstRoundTools[0].content);
  assert.equal(claimObservation.facts.claim_id, 'EXP-0001');
  assert.equal(JSON.stringify(claimObservation).includes('scope change was agreed by email'), false);
  assert.equal(JSON.stringify(claimObservation).includes('M. Chen'), false);

  assert.equal(requests[2].body.messages.filter((m) => m.role === 'tool').length, 7);
});

test('the sixth model decision round is bounded: a full tool batch runs, then the loop stops', async () => {
  const queue = Array.from({ length: 6 }, (_, index) => completion({
    toolCalls: [{
      id: `call_${index + 1}`,
      name: 'retrieve_standard',
      arguments: { domain: 'accounting', query: 'development expenditure capitalisation intangible asset software' }
    }],
    prompt: 100 + index, completionTokens: 10, total: 110 + index
  }));
  const provider = new OpenAICompatibleProvider({
    baseUrl: 'https://llm.example.test/v1', apiKey: 'test-key', model: 'live-model-2026',
    fetchImpl: async () => jsonResponse(queue.shift())
  });

  const result = await runCase(g01, { provider });
  assert.equal(result.provider.chat_usage.length, 6);
  assert.equal(result.loop.steps_used, 6);
  assert.equal(result.loop.max_steps, 6);
  assert.equal(result.loop.step_limit_reached, true);
  assert.equal(result.loop.final_content, null);
  assert.equal(result.tool_calls.length, 6);
  assert.equal(result.tool_calls.at(-1).step, 6);
});

test('an invalid tool call returns a safe error Observation to the model and the loop continues', async () => {
  const requests = [];
  const queue = [
    completion({ toolCalls: [{ name: 'get_claim', arguments: {} }], prompt: 100, completionTokens: 10, total: 110 }),
    completion({ content: 'Missing argument; stopping for clarification.', prompt: 120, completionTokens: 10, total: 130 }),
    completion({ content: 'Missing argument; stopping for clarification after guard grounding.', prompt: 140, completionTokens: 10, total: 150 })
  ];
  const provider = new OpenAICompatibleProvider({
    baseUrl: 'https://llm.example.test/v1', apiKey: 'test-key', model: 'live-model-2026',
    fetchImpl: async (url, options) => {
      requests.push({ body: JSON.parse(options.body) });
      return jsonResponse(queue.shift());
    }
  });

  const result = await runCase(g01, { provider });
  assert.equal(result.tool_calls[0].ok, false);
  assert.equal(result.tool_calls[0].observation.status, 'error');
  assert.equal(result.tool_calls[0].observation.next_action, 'ask_clarification');
  assert.equal(result.loop.steps_used, 3);
  assert.match(result.loop.final_content, /stopping for clarification after guard grounding/);
  assert.ok(result.tool_calls.some((call) => call.source === 'workflow_grounding_guard'));
  const errorMessage = requests[1].body.messages.find((m) => m.role === 'tool');
  const observation = JSON.parse(errorMessage.content);
  assert.equal(observation.facts.error_code, 'MISSING_ARGUMENT');
  assert.deepEqual(Object.keys(observation.facts).sort(), ['error_code', 'error_message']);
  assert.equal(JSON.stringify(observation).includes('at ToolError'), false);
});

test('P2 provider retries transient 503/network errors and reports retry_count', async () => {
  let calls = 0;
  const sleeps = [];
  const provider = new OpenAICompatibleProvider({
    baseUrl: 'https://llm.example.test/v1', apiKey: 'test-key', model: 'live-model-2026',
    retryBaseMs: 10, sleepImpl: async (ms) => { sleeps.push(ms); },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return jsonResponse({ error: 'busy' }, 503);
      if (calls === 2) throw new Error('socket hang up');
      return jsonResponse(completion({ content: 'recovered' }));
    }
  });
  provider.init({ system: 's', user: 'u', tools: [] });
  const response = await provider.next({ state: {}, step: 1 });
  assert.equal(calls, 3, 'two transient failures then success; no extra successful calls');
  assert.deepEqual(sleeps, [10, 20], 'exponential backoff between attempts');
  assert.equal(provider.lastRetryCount, 2);
  assert.equal(provider.chatSpans[0].retry_count, 2);
  assert.equal(response.content, 'recovered');
});

test('P2 provider surfaces a structured error after retries are exhausted', async () => {
  let calls = 0;
  const provider = new OpenAICompatibleProvider({
    baseUrl: 'https://llm.example.test/v1', apiKey: 'test-key', model: 'live-model-2026',
    maxRetries: 2, retryBaseMs: 0, sleepImpl: async () => {},
    fetchImpl: async () => { calls += 1; return jsonResponse({ error: 'unavailable' }, 503); }
  });
  provider.init({ system: 's', user: 'u', tools: [] });
  await assert.rejects(() => provider.next({ state: {}, step: 1 }), (err) => err instanceof ProviderError && err.code === 'LLM_HTTP_ERROR');
  assert.equal(calls, 3);
});

test('P2 JSON repair recovers fenced/prose-wrapped/trailing-comma tool arguments and keeps unrepairable ones explicit', () => {
  const fenced = repairJsonText('```json\n{"claim_id":"EXP-0001",}\n```');
  assert.deepEqual(fenced.value, { claim_id: 'EXP-0001' });
  assert.equal(fenced.repaired, true);

  const prose = safeParseArguments('Here is the call: {"domain":"accounting","query":"IAS 38",} thanks');
  assert.deepEqual(prose, { domain: 'accounting', query: 'IAS 38' });

  const smart = safeParseArguments('{\u201Cid\u201D:\u201CIAS 38\u201D}');
  assert.deepEqual(smart, { id: 'IAS 38' });

  assert.deepEqual(safeParseArguments('{"id": "IAS 38"'), { __parse_error: '{"id": "IAS 38"' });
  assert.deepEqual(safeParseArguments('{"id": "IAS 38"}'), { id: 'IAS 38' });
  assert.deepEqual(safeParseArguments(''), {});
});