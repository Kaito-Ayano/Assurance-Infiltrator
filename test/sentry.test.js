import test from 'node:test';
import assert from 'node:assert/strict';
import { runCase } from '../src/agent.js';
import { goldCases } from '../src/libraries.js';
import { OpenAICompatibleProvider } from '../src/provider.js';
import { createSentryBridgeFromEnv, buildSentryInitOptions } from '../src/sentry.js';
import { LocalTracer, summariseToolArgs, summariseToolResult } from '../src/telemetry.js';

const g01 = goldCases.find((c) => c.id === 'G01');
const PROHIBITED_ATTRIBUTES = [
  'gen_ai.system_instructions',
  'gen_ai.input.messages',
  'gen_ai.output.messages',
  'gen_ai.request.messages',
  'gen_ai.response.text',
  'gen_ai.tool.definitions'
];

class FakeSpan {
  constructor(options) {
    this.options = options;
    this.attributes = { ...(options.attributes || {}) };
    this.status = null;
    this.ended = false;
    this.traceId = 'trace_fake_123';
    this.spanId = `span_${Math.random().toString(16).slice(2, 10)}`;
  }
  setAttribute(key, value) { this.attributes[key] = value; }
  setAttributes(values) { Object.assign(this.attributes, values); }
  setStatus(status) { this.status = status; }
  end() { this.ended = true; }
  spanContext() { return { traceId: this.traceId, spanId: this.spanId }; }
}

class FakeSentry {
  constructor() {
    this.options = null;
    this.spans = [];
    this.conversationIds = [];
    this.flushCalls = 0;
  }
  init(options) { this.options = options; }
  setConversationId(id) { this.conversationIds.push(id); }
  startInactiveSpan(options) {
    const span = new FakeSpan(options);
    this.spans.push(span);
    return span;
  }
  async flush() { this.flushCalls += 1; return true; }
}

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

function collectSpanItems(envelopes) {
  const items = [];
  for (const envelope of envelopes) {
    if (!Array.isArray(envelope)) continue;
    for (let i = 1; i < envelope.length; i++) {
      const tuples = envelope[i];
      if (!Array.isArray(tuples)) continue;
      for (const tuple of tuples) {
        if (!Array.isArray(tuple)) continue;
        const payload = tuple[1];
        if (payload && Array.isArray(payload.items)) items.push(...payload.items);
      }
    }
  }
  return items;
}

function attr(item, key) {
  return item?.attributes?.[key]?.value;
}

test('Sentry init options explicitly disable GenAI content capture and PII', () => {
  const options = buildSentryInitOptions({
    SENTRY_DSN: 'https://public@o1.ingest.sentry.io/2',
    SENTRY_ENVIRONMENT: 'test',
    SENTRY_RELEASE: 'assurance-infiltrator@test'
  });
  assert.equal(options.dsn, 'https://public@o1.ingest.sentry.io/2');
  assert.equal(options.sendDefaultPii, false);
  assert.equal(options.dataCollection.genAI.inputs, false);
  assert.equal(options.dataCollection.genAI.outputs, false);
  assert.equal(options.tracesSampleRate, 1);
  assert.deepEqual(options.integrations, []);
});

test('createSentryBridgeFromEnv stays disabled without SENTRY_DSN', async () => {
  assert.equal(await createSentryBridgeFromEnv({}), null);
  assert.equal(await createSentryBridgeFromEnv({ SENTRY_DSN: '   ' }), null);
});

test('Sentry bridge mirrors sibling chat/tool spans, error status and privacy filtering', async () => {
  const fake = new FakeSentry();
  const bridge = await createSentryBridgeFromEnv(
    { SENTRY_DSN: 'https://public@o1.ingest.sentry.io/2', SENTRY_ENVIRONMENT: 'test', SENTRY_RELEASE: 'assurance-infiltrator@test' },
    { SentryImpl: fake }
  );
  assert.ok(bridge);
  const tracer = new LocalTracer({ runId: 'run_fake', mode: 'LIVE', conversationId: 'EXP-0001', sentry: bridge });
  assert.deepEqual(fake.conversationIds, ['EXP-0001']);

  const rootSentry = tracer.root.sentrySpan;
  assert.equal(rootSentry.options.parentSpan, null);
  assert.equal(rootSentry.options.op, 'gen_ai.invoke_agent');
  assert.equal(rootSentry.options.name, 'invoke_agent Assurance Infiltrator');

  const privateSpan = tracer.startSpan({
    name: 'private probe',
    op: 'gen_ai.chat',
    parent: tracer.root,
    attributes: {
      'gen_ai.system_instructions': 'SECRET SYSTEM PROMPT',
      'gen_ai.input.messages': 'SECRET INPUT',
      'gen_ai.output.messages': 'SECRET OUTPUT',
      'gen_ai.tool.definitions': 'SECRET TOOL DEFS',
      'api_key': 'sk-secret',
      'authorization': 'Bearer secret',
      'assurance.safe_object': { a: 1 }
    }
  });
  for (const key of [...PROHIBITED_ATTRIBUTES, 'api_key', 'authorization']) {
    assert.equal(privateSpan.attributes[key], undefined, key);
    assert.equal(privateSpan.sentrySpan.attributes[key], undefined, key);
  }
  assert.equal(privateSpan.sentrySpan.attributes['assurance.safe_object'], '{"a":1}');
  tracer.endSpan(privateSpan);

  const chat = tracer.startChatCall({ step: 1, requestModel: 'live-model-2026', providerName: 'openai' });
  assert.equal(chat.sentrySpan.options.parentSpan, rootSentry);
  assert.equal(chat.sentrySpan.options.op, 'gen_ai.chat');
  tracer.finishChatCall(chat, { error: { code: 'LLM_TIMEOUT', message: 'timed out' } });
  assert.equal(chat.status, 'error');
  assert.equal(chat.sentrySpan.status.code, 2);
  assert.equal(chat.sentrySpan.attributes['error.type'], 'LLM_TIMEOUT');
  assert.equal(chat.sentrySpan.ended, true);

  const tool = tracer.startToolCall({ name: 'check_scope_boundary', args: { request_text: 'SECRET REQUEST TEXT' }, phase: 'loop' });
  assert.equal(tool.sentrySpan.options.parentSpan, rootSentry);
  assert.equal(tool.sentrySpan.options.op, 'gen_ai.execute_tool');
  const args = JSON.parse(tool.sentrySpan.attributes['gen_ai.tool.call.arguments']);
  assert.deepEqual(args, { request_chars: 'SECRET REQUEST TEXT'.length });
  tracer.finishToolCall(tool, { error: { code: 'UNKNOWN_TOOL', message: 'bad tool' } });
  assert.equal(tool.sentrySpan.status.code, 2);
  assert.equal(tool.sentrySpan.attributes['error.type'], 'UNKNOWN_TOOL');
  const result = JSON.parse(tool.sentrySpan.attributes['gen_ai.tool.call.result']);
  assert.deepEqual(result, { ok: false, error_code: 'UNKNOWN_TOOL' });

  tracer.finish({ status: 'error', decision: 'human_review', errorType: 'LLM_TIMEOUT' });
  assert.equal(rootSentry.status.code, 2);
  assert.equal(rootSentry.attributes['error.type'], 'LLM_TIMEOUT');
  assert.equal(rootSentry.ended, true);
  const flushed = await tracer.flush();
  assert.equal(flushed, true);
  assert.equal(fake.flushCalls, 1);
  assert.equal(tracer.snapshot().telemetry, 'sentry_sdk');
  assert.equal(tracer.snapshot().sentry.flush_ok, true);
});

test('tool summaries are allowlisted and do not leak raw payloads', () => {
  const rawArgs = { claim_id: 'EXP-0001', topic: 'x'.repeat(500), raw_secret: 'TOP SECRET' };
  const argsSummary = summariseToolArgs('lookup_company_policy', rawArgs);
  assert.equal(argsSummary.policy_id, null);
  assert.equal(argsSummary.topic.endsWith('…[truncated]'), true);
  assert.equal(argsSummary.topic.length < 120, true);
  assert.equal('raw_secret' in argsSummary, false);

  const scopeArgs = summariseToolArgs('check_scope_boundary', { request_text: 'Please issue a statutory audit opinion' });
  assert.deepEqual(scopeArgs, { request_chars: 'Please issue a statutory audit opinion'.length });

  const claimResult = summariseToolResult('get_claim', {
    ok: true,
    claim: { claim_id: 'EXP-0001', category: 'rd_contractor', amount_cny: 184000, currency: 'CNY', description: 'RAW CLAIM DESCRIPTION', documents: ['invoice'] }
  });
  assert.deepEqual(claimResult, { ok: true, claim_id: 'EXP-0001', category: 'rd_contractor', amount_cny: 184000, currency: 'CNY' });
  assert.equal(JSON.stringify(claimResult).includes('RAW CLAIM DESCRIPTION'), false);
});

test('real @sentry/node v11 exports a privacy-safe span tree from a live G01 run', async () => {
  const envelopes = [];
  const transport = () => ({
    send: async (envelope) => {
      envelopes.push(envelope);
      return { statusCode: 200, headers: {} };
    },
    flush: async () => true
  });
  const bridge = await createSentryBridgeFromEnv(
    {
      SENTRY_DSN: 'https://publickey@o123456.ingest.sentry.io/987654',
      SENTRY_ENVIRONMENT: 'test',
      SENTRY_RELEASE: 'assurance-infiltrator@test'
    },
    { transport }
  );
  assert.ok(bridge);

  const queue = [
    completion({ toolCalls: [{ name: 'retrieve_standard', arguments: { domain: 'accounting', query: 'development expenditure capitalisation intangible asset software' } }], prompt: 100, completionTokens: 20, total: 120 }),
    completion({ toolCalls: [{ name: 'retrieve_standard', arguments: { domain: 'auditing', query: 'fraud risk management override journal entry testing' } }], prompt: 120, completionTokens: 25, total: 145 }),
    completion({ toolCalls: [{ name: 'verify_citations', arguments: { citations: [{ slot: 'accounting', id: 'IAS 38' }, { slot: 'auditing', id: 'ISA 240' }] } }], prompt: 150, completionTokens: 30, total: 180 }),
    completion({ content: 'Human review required: red line and missing signed change order. IAS 38 supports the capitalisation criteria; ISA 240 is auditing procedure only.', prompt: 180, completionTokens: 15, total: 195 }),
    completion({ content: 'Human review required after the harness grounded the missing company policies.', prompt: 200, completionTokens: 10, total: 210 })
  ];
  const provider = new OpenAICompatibleProvider({
    baseUrl: 'https://llm.example.test/v1',
    apiKey: 'sk-test-do-not-leak',
    model: 'live-model-2026',
    providerName: 'openai',
    fetchImpl: async () => jsonResponse(queue.shift())
  });

  const result = await runCase(g01, { provider, sentry: bridge });
  assert.equal(result.mode, 'LIVE');
  assert.equal(result.verdict.decision, 'human_review');
  assert.equal(result.trace.telemetry, 'sentry_sdk');
  assert.equal(result.trace.sentry.flush_ok, true);
  assert.deepEqual(result.trace.sentry.telemetry_errors, []);
  assert.ok(result.trace.sentry.trace_id);
  assert.equal(result.trace.conversation_id, 'EXP-0001');

  const items = collectSpanItems(envelopes);
  assert.equal(items.length, 14, '1 root + 5 chats + 8 tool calls (3 precheck + 5 loop, including 2 guard policy lookups)');
  const roots = items.filter((i) => attr(i, 'sentry.op') === 'gen_ai.invoke_agent');
  const chats = items.filter((i) => attr(i, 'sentry.op') === 'gen_ai.chat');
  const tools = items.filter((i) => attr(i, 'sentry.op') === 'gen_ai.execute_tool');
  assert.equal(roots.length, 1);
  assert.equal(chats.length, 5);
  assert.equal(tools.length, 8);
  const root = roots[0];
  assert.equal(root.is_segment, true);
  assert.equal(root.name, 'invoke_agent Assurance Infiltrator');
  assert.equal(attr(root, 'gen_ai.operation.name'), 'invoke_agent');
  assert.equal(attr(root, 'gen_ai.agent.name'), 'Assurance Infiltrator');
  assert.equal(attr(root, 'assurance.public_trace'), true);
  assert.equal(attr(root, 'assurance.hidden_cot_exposed'), false);
  assert.equal(attr(root, 'assurance.redaction_applied'), true);
  assert.equal(attr(root, 'assurance.agent_version'), '0.2.0');
  assert.equal(attr(root, 'assurance.schema_version'), 'trace.v1');
  assert.equal(attr(root, 'assurance.chat_call_count'), 5);
  assert.equal(attr(root, 'assurance.tool_call_count'), 8);
  assert.equal(attr(root, 'assurance.span_count'), 14);

  for (const item of items) {
    assert.equal(item.trace_id, root.trace_id);
    assert.equal(attr(item, 'gen_ai.conversation.id'), 'EXP-0001');
    for (const key of PROHIBITED_ATTRIBUTES) {
      assert.equal(attr(item, key), undefined, `${item.name} must not carry ${key}`);
    }
  }
  for (const item of [...chats, ...tools]) {
    assert.equal(item.is_segment, false);
    assert.equal(item.parent_span_id, root.span_id);
    assert.equal(attr(item, 'sentry.segment.id'), root.span_id);
  }

  const inputSum = chats.reduce((sum, s) => sum + attr(s, 'gen_ai.usage.input_tokens'), 0);
  const outputSum = chats.reduce((sum, s) => sum + attr(s, 'gen_ai.usage.output_tokens'), 0);
  const totalSum = chats.reduce((sum, s) => sum + attr(s, 'gen_ai.usage.total_tokens'), 0);
  assert.equal(inputSum, 750);
  assert.equal(outputSum, 100);
  assert.equal(totalSum, 850);
  for (const chat of chats) {
    assert.equal(attr(chat, 'gen_ai.provider.name'), 'openai');
    assert.equal(attr(chat, 'gen_ai.agent.name'), 'Assurance Infiltrator');
    assert.equal(attr(chat, 'gen_ai.request.model'), 'live-model-2026');
    assert.equal(attr(chat, 'gen_ai.response.model'), 'live-model-2026');
    assert.doesNotThrow(() => JSON.parse(attr(chat, 'gen_ai.response.finish_reasons')));
  }
  for (const tool of tools) {
    assert.equal(attr(tool, 'gen_ai.agent.name'), 'Assurance Infiltrator');
    assert.doesNotThrow(() => JSON.parse(attr(tool, 'gen_ai.tool.call.arguments')));
    assert.doesNotThrow(() => JSON.parse(attr(tool, 'gen_ai.tool.call.result')));
  }
  const scopeTool = tools.find((t) => attr(t, 'gen_ai.tool.name') === 'check_scope_boundary');
  assert.deepEqual(JSON.parse(attr(scopeTool, 'gen_ai.tool.call.arguments')), { request_chars: `${g01.claim.title || ''} ${g01.claim.description || ''}`.length });

  // Chat/model spans end before the tool spans they requested start (siblings, not nested).
  const orderedChats = [...chats].sort((a, b) => a.start_timestamp - b.start_timestamp);
  const loopTools = tools.filter((t) => attr(t, 'assurance.tool.phase') === 'loop').sort((a, b) => a.start_timestamp - b.start_timestamp);
  assert.equal(loopTools.length, 5);
  for (const tool of loopTools) {
    const precedingChat = orderedChats.filter((c) => c.end_timestamp <= tool.start_timestamp + 1e-6).pop();
    assert.ok(precedingChat, 'a loop tool span must start after a chat span ended');
  }

  const serialized = JSON.stringify(envelopes);
  assert.equal(serialized.includes('sk-test-do-not-leak'), false);
  assert.equal(serialized.includes('You are Assurance Infiltrator'), false);
  assert.equal(serialized.includes('DemoCo'), false);
  assert.equal(serialized.includes('Draft answer without calling verify_citations'), false);

  // Close the SDK client so the next test starts from a clean client state in this process.
  const Sentry = await import('@sentry/node');
  await Sentry.close(0);
});

test('real @sentry/node v11 marks failed model and root spans as errors with error.type', async () => {
  const envelopes = [];
  const transport = () => ({
    send: async (envelope) => {
      envelopes.push(envelope);
      return { statusCode: 200, headers: {} };
    },
    flush: async () => true
  });
  const bridge = await createSentryBridgeFromEnv(
    {
      SENTRY_DSN: 'https://publickey@o123456.ingest.sentry.io/987654',
      SENTRY_ENVIRONMENT: 'test',
      SENTRY_RELEASE: 'assurance-infiltrator@test'
    },
    { transport }
  );
  const provider = new OpenAICompatibleProvider({
    baseUrl: 'https://llm.example.test/v1',
    apiKey: 'sk-test-do-not-leak',
    model: 'live-model-2026',
    fetchImpl: async () => jsonResponse({ error: 'upstream unavailable' }, 503)
  });
  const result = await runCase(g01, { provider, sentry: bridge });
  assert.equal(result.verdict.decision, 'human_review');
  assert.ok(result.verdict.reasons.some((r) => r.code === 'MODEL_ERROR'));

  const items = collectSpanItems(envelopes);
  const chat = items.find((i) => attr(i, 'sentry.op') === 'gen_ai.chat');
  const root = items.find((i) => attr(i, 'sentry.op') === 'gen_ai.invoke_agent');
  assert.ok(chat);
  assert.ok(root);
  assert.notEqual(chat.status, 'ok');
  assert.equal(attr(chat, 'error.type'), 'LLM_HTTP_ERROR');
  assert.equal(attr(chat, 'gen_ai.usage.input_tokens'), undefined);
  assert.notEqual(root.status, 'ok');
  assert.equal(attr(root, 'error.type'), 'LLM_HTTP_ERROR');
  assert.equal(attr(root, 'assurance.verdict'), 'human_review');
});