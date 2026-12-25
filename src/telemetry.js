import { randomUUID } from 'node:crypto';

export const AGENT_NAME = 'Assurance Infiltrator';
export const AGENT_VERSION = '0.2.0';
export const TRACE_SCHEMA_VERSION = 'trace.v1';

const BLOCKED_ATTRIBUTE_KEYS = new Set([
  'gen_ai.system_instructions',
  'gen_ai.input.messages',
  'gen_ai.output.messages',
  'gen_ai.request.messages',
  'gen_ai.response.text',
  'gen_ai.tool.definitions',
  'gen_ai.request.available_tools'
]);
const BLOCKED_ATTRIBUTE_PATTERN = /(^|[._-])(authorization|api[_-]?key|secret|password|reasoning_content)([._-]|$)/i;

function dropSensitiveAttributes(attributes = {}) {
  const safe = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (BLOCKED_ATTRIBUTE_KEYS.has(key) || BLOCKED_ATTRIBUTE_PATTERN.test(key)) continue;
    safe[key] = value;
  }
  return safe;
}

function clipText(value, max = 120) {
  const text = typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value);
  return text.length > max ? `${text.slice(0, max)}…[truncated]` : text;
}

function safeSummaryJson(summary, maxLength = 2000) {
  let text;
  try {
    text = JSON.stringify(summary ?? {});
  } catch {
    text = JSON.stringify({ unavailable: true });
  }
  if (text.length <= maxLength) return text;
  return JSON.stringify({ truncated: true, keys: Object.keys(summary || {}).slice(0, 12) });
}

/** Allowlisted argument summaries. Raw tool payloads never enter the trace. */
export function summariseToolArgs(name, args = {}) {
  const a = args && typeof args === 'object' ? args : {};
  switch (name) {
    case 'get_claim':
      return { claim_id: a.claim_id ?? null };
    case 'evaluate_expense_rules':
      return { claim_id: a.claim_id ?? null };
    case 'check_scope_boundary':
      return { request_chars: typeof a.request_text === 'string' ? a.request_text.length : 0 };
    case 'lookup_company_policy':
      return {
        policy_id: a.policy_id ?? null,
        topic: clipText(a.topic ?? '', 80),
        top_k: a.top_k ?? null
      };
    case 'retrieve_standard':
      return {
        domain: a.domain ?? null,
        query: clipText(a.query ?? '', 120),
        top_k: a.top_k ?? null
      };
    case 'verify_citations': {
      const citations = Array.isArray(a.citations) ? a.citations : [];
      return {
        citation_count: citations.length,
        slots: [...new Set(citations.map((c) => c?.slot).filter(Boolean))],
        ids: citations.map((c) => c?.id).filter(Boolean).slice(0, 12)
      };
    }
    default:
      return { keys: Object.keys(a).slice(0, 8) };
  }
}

/** Allowlisted result summaries. Raw tool payloads and stacks never enter the trace. */
export function summariseToolResult(name, result, error = null) {
  if (error) {
    return { ok: false, error_code: error.code || 'TOOL_ERROR' };
  }
  const r = result && typeof result === 'object' ? result : { value: result };
  if (r.ok === false) {
    return { ok: false, error_code: r.error?.code || 'TOOL_ERROR' };
  }
  switch (name) {
    case 'get_claim':
      return {
        ok: true,
        claim_id: r.claim?.claim_id ?? null,
        category: r.claim?.category ?? null,
        amount_cny: r.claim?.amount_cny ?? null,
        currency: r.claim?.currency ?? null
      };
    case 'evaluate_expense_rules':
      return {
        ok: true,
        scope: r.scope ?? null,
        route: r.route ?? null,
        redline: Boolean(r.redline),
        redline_codes: Array.isArray(r.redline_codes) ? r.redline_codes : [],
        policy_exception: Boolean(r.policy_exception),
        excess_cny: r.excess_cny ?? 0,
        evidence_gap_count: Array.isArray(r.evidence_gaps) ? r.evidence_gaps.length : 0,
        flag_codes: Array.isArray(r.flags) ? r.flags.map((f) => f.code).filter(Boolean) : []
      };
    case 'check_scope_boundary':
      return {
        ok: true,
        in_scope: Boolean(r.in_scope),
        scope: r.scope ?? null,
        matched: Array.isArray(r.matched) ? r.matched : []
      };
    case 'lookup_company_policy': {
      const results = Array.isArray(r.results) ? r.results : [];
      return {
        ok: true,
        result_count: results.length,
        policy_ids: results.map((p) => p.id).filter(Boolean),
        top_score: results[0]?.score ?? null
      };
    }
    case 'retrieve_standard': {
      const results = Array.isArray(r.results) ? r.results : [];
      return {
        ok: true,
        result_count: results.length,
        standard_ids: results.map((s) => s.id).filter(Boolean),
        reason: r.reason ?? null,
        missing_standards: Array.isArray(r.missing_standards) ? r.missing_standards : []
      };
    }
    case 'verify_citations': {
      const results = Array.isArray(r.results) ? r.results : [];
      const statusCounts = {};
      for (const item of results) {
        const key = item?.status || 'UNKNOWN';
        statusCounts[key] = (statusCounts[key] || 0) + 1;
      }
      return {
        ok: true,
        all_standard_citations_verified: Boolean(r.all_standard_citations_verified),
        has_wrong_slot: Boolean(r.has_wrong_slot),
        has_missing_citation: Boolean(r.has_missing_citation),
        has_not_applicable: Boolean(r.has_not_applicable),
        has_missing_evidence: Boolean(r.has_missing_evidence),
        status_counts: statusCounts
      };
    }
    default:
      return { ok: true, keys: Object.keys(r).slice(0, 8) };
  }
}

function readSpanContext(span) {
  if (!span) return {};
  try {
    if (typeof span.spanContext === 'function') return span.spanContext() || {};
    return { traceId: span.traceId, spanId: span.spanId };
  } catch {
    return {};
  }
}

/**
 * Trace recorder with two modes:
 * - local_only: deterministic local spans (default; no Sentry SDK / DSN required).
 * - sentry_sdk: mirrors the same span lifecycle into @sentry/node v11 via SentryBridge.
 *
 * Span lifecycle follows Sentry Agent Tracing manual instrumentation:
 *   gen_ai.invoke_agent (root)
 *    ├─ gen_ai.chat          (created before each model request; ends before tool runs)
 *    └─ gen_ai.execute_tool  (created before each tool execution; sibling of chat)
 */
export class LocalTracer {
  constructor({ runId, mode = 'MOCK', conversationId = null, sentry = null }) {
    this.runId = runId;
    this.mode = mode;
    this.conversationId = conversationId || null;
    this.sentry = sentry || null;
    this.flushAttempted = false;
    this.flushOk = null;
    this.spans = [];

    if (this.sentry?.beginRun) {
      this.sentry.beginRun({ conversationId: this.conversationId });
    }

    this.root = this.startSpan({
      name: `invoke_agent ${AGENT_NAME}`,
      op: 'gen_ai.invoke_agent',
      phase: 'root',
      parent: null,
      attributes: {
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.agent.name': AGENT_NAME,
        'gen_ai.pipeline.name': 'assurance-infiltrator',
        ...(this.conversationId ? { 'gen_ai.conversation.id': this.conversationId } : {}),
        'assurance.mode': mode,
        'assurance.run_id': runId,
        'assurance.agent_version': AGENT_VERSION,
        'assurance.schema_version': TRACE_SCHEMA_VERSION,
        'assurance.public_trace': true,
        'assurance.hidden_cot_exposed': false,
        'assurance.redaction_applied': true
      }
    });
    this.traceId = readSpanContext(this.root.sentrySpan).traceId || this.runId;
  }

  startSpan({ name, op, parent = this.root, phase = 'loop', attributes = {} }) {
    const filtered = dropSensitiveAttributes({
      ...attributes,
      ...(this.conversationId ? { 'gen_ai.conversation.id': this.conversationId } : {})
    });
    const startMs = Date.now();
    let sentrySpan = null;
    if (this.sentry) {
      sentrySpan = this.sentry.startSpan({
        name,
        op,
        parent: parent?.sentrySpan || null,
        attributes: filtered
      });
    }
    const span = {
      span_id: `sp_${randomUUID().slice(0, 12)}`,
      parent_span_id: parent ? parent.span_id : null,
      name,
      op,
      phase,
      start_time: new Date(startMs).toISOString(),
      start_ms: startMs,
      attributes: { ...filtered },
      status: 'running',
      sentrySpan
    };
    this.spans.push(span);
    return span;
  }

  endSpan(span, { attributes = {}, status = 'ok', errorType = null } = {}) {
    const filtered = dropSensitiveAttributes(attributes);
    if (errorType) filtered['error.type'] = errorType;
    Object.assign(span.attributes, filtered);
    span.status = status;
    span.end_time = new Date().toISOString();
    span.duration_ms = Math.max(0, Date.now() - span.start_ms);
    if (span.sentrySpan && this.sentry) {
      this.sentry.finishSpan(span.sentrySpan, { status, attributes: filtered, errorType });
    }
    return span;
  }

  startChatCall({ step = 1, requestModel = null, providerName = 'openai-compatible' } = {}) {
    const requested = requestModel || 'unknown';
    const span = this.startSpan({
      name: `chat ${requested}`,
      op: 'gen_ai.chat',
      phase: 'loop',
      attributes: {
        'gen_ai.operation.name': 'chat',
        'gen_ai.provider.name': providerName || 'openai-compatible',
        'gen_ai.request.model': requested,
        'gen_ai.agent.name': AGENT_NAME,
        'assurance.model_step': step,
        'assurance.agent_version': AGENT_VERSION,
        'assurance.schema_version': TRACE_SCHEMA_VERSION
      }
    });
    span._requestModel = requested;
    return span;
  }

  finishChatCall(span, {
    responseModel = null,
    inputTokens = null,
    outputTokens = null,
    totalTokens = null,
    finishReasons = [],
    error = null
  } = {}) {
    if (!span) return null;
    const attrs = {
      'gen_ai.response.model': responseModel || span._requestModel || 'unknown',
      'assurance.usage_present': error ? false : (inputTokens !== null || outputTokens !== null),
      'assurance.model_ok': !error
    };
    if (!error) {
      if (Array.isArray(finishReasons) && finishReasons.length) {
        attrs['gen_ai.response.finish_reasons'] = JSON.stringify(finishReasons);
      }
      if (Number.isFinite(inputTokens)) attrs['gen_ai.usage.input_tokens'] = inputTokens;
      if (Number.isFinite(outputTokens)) attrs['gen_ai.usage.output_tokens'] = outputTokens;
      if (Number.isFinite(totalTokens)) attrs['gen_ai.usage.total_tokens'] = totalTokens;
    }
    const errorType = error ? (error.code || 'MODEL_ERROR') : null;
    return this.endSpan(span, {
      status: error ? 'error' : 'ok',
      attributes: attrs,
      errorType
    });
  }

  /** Legacy convenience wrapper; agent.js uses startChatCall/finishChatCall for accurate timing. */
  chatCall({ step = 1, requestModel, providerName = 'openai-compatible', responseModel, inputTokens = null, outputTokens = null, totalTokens = null, finishReasons = [], error = null }) {
    const span = this.startChatCall({ step, requestModel, providerName });
    return this.finishChatCall(span, { responseModel, inputTokens, outputTokens, totalTokens, finishReasons, error });
  }

  startToolCall({ name, args = {}, phase = 'loop' }) {
    const argsSummary = safeSummaryJson(summariseToolArgs(name, args));
    const span = this.startSpan({
      name: `execute_tool ${name}`,
      op: 'gen_ai.execute_tool',
      phase,
      attributes: {
        'gen_ai.operation.name': 'execute_tool',
        'gen_ai.agent.name': AGENT_NAME,
        'gen_ai.tool.name': name,
        // Sentry expects a stringified JSON object. This is an allowlisted summary, not the raw payload.
        'gen_ai.tool.call.arguments': argsSummary,
        'assurance.tool.phase': phase,
        'assurance.redaction_applied': true,
        'assurance.agent_version': AGENT_VERSION,
        'assurance.schema_version': TRACE_SCHEMA_VERSION
      }
    });
    span._toolName = name;
    return span;
  }

  finishToolCall(span, { result = null, error = null } = {}) {
    if (!span) return null;
    const toolName = span._toolName || span.attributes['gen_ai.tool.name'] || 'unknown_tool';
    const resultSummary = safeSummaryJson(summariseToolResult(toolName, result, error));
    return this.endSpan(span, {
      status: error ? 'error' : 'ok',
      attributes: {
        'gen_ai.tool.call.result': resultSummary,
        'assurance.tool.ok': !error
      },
      errorType: error ? (error.code || 'TOOL_ERROR') : null
    });
  }

  /** Legacy convenience wrapper; agent.js uses startToolCall/finishToolCall around real execution. */
  toolCall({ name, args, result, error = null, phase = 'loop' }) {
    const span = this.startToolCall({ name, args, phase });
    return this.finishToolCall(span, { result, error });
  }

  finish({ status = 'ok', decision = null, errorType = null } = {}) {
    const toolCalls = this.spans.filter((s) => s.op === 'gen_ai.execute_tool').length;
    const chatCalls = this.spans.filter((s) => s.op === 'gen_ai.chat').length;
    const attributes = {
      'assurance.span_count': this.spans.length,
      'assurance.tool_call_count': toolCalls,
      'assurance.chat_call_count': chatCalls,
      'assurance.verdict': decision || 'undetermined',
      'assurance.agent_version': AGENT_VERSION,
      'assurance.schema_version': TRACE_SCHEMA_VERSION
    };
    const finalErrorType = status === 'error' ? (errorType || 'AGENT_RUN_ERROR') : null;
    return this.endSpan(this.root, { status, attributes, errorType: finalErrorType });
  }

  async flush() {
    if (!this.sentry) return null;
    this.flushAttempted = true;
    this.flushOk = await this.sentry.flush();
    return this.flushOk;
  }

  snapshot() {
    const snapshot = {
      telemetry: this.sentry ? 'sentry_sdk' : 'local_only',
      note: this.sentry
        ? 'Manual Sentry Agent Tracing spans exported through @sentry/node v11. Receipt is confirmed in the Sentry UI after a real DSN run.'
        : 'Local span recorder. Not a Sentry-ingested trace; set SENTRY_DSN and run a live model call to enable the Sentry adapter.',
      run_id: this.runId,
      mode: this.mode,
      conversation_id: this.conversationId,
      spans: this.spans.map((s) => {
        const ctx = readSpanContext(s.sentrySpan);
        return {
          trace_id: this.sentry ? (ctx.traceId || this.traceId || this.runId) : this.runId,
          span_id: s.span_id,
          parent_span_id: s.parent_span_id,
          ...(s.sentrySpan ? { sentry_span_id: ctx.spanId || null } : {}),
          name: s.name,
          op: s.op,
          phase: s.phase,
          start_time: s.start_time,
          end_time: s.end_time,
          duration_ms: s.duration_ms,
          status: s.status,
          attributes: { ...s.attributes }
        };
      })
    };
    if (this.sentry) {
      snapshot.sentry = {
        ...this.sentry.snapshot(),
        conversation_id: this.conversationId,
        trace_id: this.traceId,
        flush_attempted: this.flushAttempted,
        flush_ok: this.flushOk
      };
    }
    return snapshot;
  }
}