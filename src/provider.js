/**
 * OpenAI-compatible chat-completions provider with function calling.
 * Works with DeepSeek, Baidu Qianfan OpenAI-compatible endpoints and similar services.
 * No token usage is invented: if the provider omits usage, the fields stay null.
 */
import { buildObservation } from './observation.js';

export class ProviderError extends Error {
  constructor(code, message, detail = null) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

function toOpenAiTools(toolSchemas) {
  return toolSchemas.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters }
  }));
}

/**
 * Repair common model JSON defects before giving up: code fences, prose around the object,
 * smart quotes, trailing commas and raw control characters inside strings.
 * Returns { value, repaired } or throws when the text cannot be recovered.
 */
export function repairJsonText(raw) {
  if (typeof raw !== 'string') throw new SyntaxError('JSON input is not a string.');
  let text = raw.trim();
  const original = text;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) text = fenced[1].trim();
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) text = text.slice(first, last + 1);
  text = text.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");
  text = text.replace(/,\s*([}\]])/g, '$1');
  text = text.replace(/[\u0000-\u001F]+/g, (match) => (match === '\n' || match === '\r' || match === '\t' ? ' ' : ' '));
  const value = JSON.parse(text);
  return { value, repaired: text !== original };
}

export function safeParseArguments(raw) {
  if (typeof raw !== 'string') return raw && typeof raw === 'object' ? raw : {};
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    try {
      return repairJsonText(raw).value;
    } catch {
      return { __parse_error: raw };
    }
  }
}

const RETRYABLE_HTTP = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

export class OpenAICompatibleProvider {
  constructor({
    baseUrl, apiKey, model, providerName = 'openai-compatible', temperature = 0.1, timeoutMs = 60000,
    fetchImpl = globalThis.fetch, maxRetries = 2, retryBaseMs = 150, sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms))
  }) {
    this.name = 'openai-compatible';
    this.providerName = providerName || 'openai-compatible';
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.model = model;
    this.temperature = temperature;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
    this.maxRetries = Math.max(0, Number(maxRetries) || 0);
    this.retryBaseMs = Math.max(0, Number(retryBaseMs) || 0);
    this.sleepImpl = sleepImpl;
    this.messages = [];
    this.tools = [];
    this.chatSpans = [];
    this.lastRetryCount = 0;
    this.initialised = false;
  }

  init({ system, user, tools }) {
    this.messages = [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ];
    this.tools = toOpenAiTools(tools);
    this.initialised = true;
  }

  async next({ state, step = 1 }) {
    if (!this.initialised) throw new ProviderError('PROVIDER_NOT_INITIALISED', 'Call provider.init() before next().');
    const url = `${this.baseUrl}/chat/completions`;
    let response = null;
    let retriesUsed = 0;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      if (attempt > 0) await this.sleepImpl(this.retryBaseMs * 2 ** (attempt - 1));
      try {
        response = await this.fetchImpl(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`
          },
          body: JSON.stringify({
            model: this.model,
            messages: this.messages,
            tools: this.tools,
            tool_choice: 'auto',
            temperature: this.temperature
          }),
          signal: AbortSignal.timeout(this.timeoutMs)
        });
      } catch (err) {
        if (attempt < this.maxRetries) {
          retriesUsed = attempt + 1;
          continue;
        }
        this.lastRetryCount = retriesUsed;
        throw new ProviderError('LLM_NETWORK_ERROR', `Model request failed after ${retriesUsed + 1} attempt(s): ${err.message}`);
      }

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        if (RETRYABLE_HTTP.has(response.status) && attempt < this.maxRetries) {
          retriesUsed = attempt + 1;
          continue;
        }
        this.lastRetryCount = retriesUsed;
        throw new ProviderError('LLM_HTTP_ERROR', `Model endpoint returned HTTP ${response.status}.`, body.slice(0, 800));
      }
      break;
    }
    this.lastRetryCount = retriesUsed;

    let data;
    try {
      data = await response.json();
    } catch (err) {
      throw new ProviderError('LLM_INVALID_JSON', `Model endpoint returned invalid JSON: ${err.message}`);
    }
    const choice = data.choices?.[0];
    if (!choice?.message) throw new ProviderError('LLM_EMPTY_RESPONSE', 'Model response contained no choices[0].message.');

    const message = choice.message;
    const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    // Preserve the assistant tool-call message exactly enough for the next turn.
    this.messages.push({
      role: 'assistant',
      content: message.content ?? null,
      ...(rawCalls.length ? { tool_calls: rawCalls } : {})
    });

    const usage = data.usage || {};
    const inputTokens = Number.isFinite(usage.prompt_tokens) ? usage.prompt_tokens : null;
    const outputTokens = Number.isFinite(usage.completion_tokens) ? usage.completion_tokens : null;
    const totalTokens = Number.isFinite(usage.total_tokens)
      ? usage.total_tokens
      : inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null;

    const usageRecord = {
      step,
      request_model: this.model,
      response_model: data.model || this.model,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: totalTokens,
      finish_reasons: Array.isArray(data.choices) ? data.choices.map((c) => c.finish_reason).filter(Boolean) : [],
      usage_present: inputTokens !== null || outputTokens !== null,
      retry_count: retriesUsed
    };
    this.chatSpans.push(usageRecord);

    return {
      tool_calls: rawCalls.map((tc) => ({
        id: tc.id,
        name: tc.function?.name,
        arguments: safeParseArguments(tc.function?.arguments)
      })),
      content: message.content ?? null,
      usage: usageRecord
    };
  }

  observeToolResult({ call, result, error, observation = null }) {
    // Only the safe Observation enters the model context; the raw ToolResult stays internal.
    const safeObservation = observation || buildObservation(call.name, result, error);
    this.messages.push({
      role: 'tool',
      tool_call_id: call.id,
      name: call.name,
      content: JSON.stringify(safeObservation)
    });
  }

  observeWorkflowGuardBatch({ calls = [], observations = [] }) {
    // The model returned a premature final answer without calling tools. The harness ran the
    // controlled grounding guard instead; replace that assistant message with a valid synthetic
    // assistant tool_calls turn so the next model round receives the real tool observations.
    const last = this.messages[this.messages.length - 1];
    if (last?.role === 'assistant' && !last.tool_calls) this.messages.pop();
    this.messages.push({
      role: 'assistant',
      content: null,
      tool_calls: calls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: JSON.stringify(call.arguments || {}) }
      }))
    });
    calls.forEach((call, index) => {
      this.messages.push({
        role: 'tool',
        tool_call_id: call.id,
        name: call.name,
        content: JSON.stringify(observations[index] ?? null)
      });
    });
  }
}

export function createProviderFromEnv(env = process.env) {
  if (!env.LLM_API_KEY || !env.LLM_BASE_URL || !env.LLM_MODEL) return null;
  return new OpenAICompatibleProvider({
    baseUrl: env.LLM_BASE_URL,
    apiKey: env.LLM_API_KEY,
    model: env.LLM_MODEL,
    providerName: env.LLM_PROVIDER || 'openai-compatible',
    timeoutMs: Number(env.LLM_TIMEOUT_MS || 60000)
  });
}