/**
 * Sentry Agent Tracing bridge for @sentry/node v11.
 *
 * Official API basis (checked 2026-12-25):
 *   https://docs.sentry.io/platforms/javascript/guides/node/agent-tracing/
 *   https://docs.sentry.io/platforms/javascript/guides/node/agent-tracing/manual-instrumentation/
 *
 * Course boundary basis:
 *   D:\小哲Agent课程\课程知识库\01_基础通识\26_Trace：看清 Agent 每一步为什么这样做.md
 *   D:\小哲Agent课程\课程知识库\02_小哲电商客服Agent\故事课\第37课_...Trace 可观测.md
 *
 * Privacy: @sentry/node v11 records GenAI inputs/outputs by default for its
 * automatic AI integrations. We explicitly disable dataCollection.genAI and
 * sendDefaultPii, and we never set system_instructions / input.messages /
 * output.messages / raw tool payload attributes on manual spans.
 */

const DEFAULT_RELEASE = 'assurance-infiltrator@0.2.0';
const SPAN_STATUS_ERROR = 2;

export function sanitizeSentryAttributes(attributes = {}) {
  const safe = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value === null || value === undefined) continue;
    if (typeof value === 'string' || typeof value === 'boolean') {
      safe[key] = value;
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) safe[key] = value;
    } else {
      try {
        safe[key] = JSON.stringify(value);
      } catch {
        // Omit values that cannot be serialised; never crash the audit run for telemetry.
      }
    }
  }
  return safe;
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

export class SentryBridge {
  constructor({ Sentry, environment, release, dsnConfigured = true }) {
    this.Sentry = Sentry;
    this.environment = environment;
    this.release = release;
    this.dsnConfigured = dsnConfigured;
    this.stats = {
      spans_started: 0,
      spans_finished: 0,
      flush_calls: 0,
      last_flush_ok: null,
      errors: []
    };
    this.conversationId = null;
    this.traceIds = new Set();
  }

  beginRun({ conversationId = null } = {}) {
    this.conversationId = conversationId;
    try {
      // Sentry applies the conversation id to AI spans on the current isolation scope.
      if (conversationId && typeof this.Sentry.setConversationId === 'function') {
        this.Sentry.setConversationId(conversationId);
      }
    } catch (err) {
      this.stats.errors.push(`beginRun: ${err?.message || 'unknown error'}`);
    }
  }

  startSpan({ name, op, parent = null, attributes = {} }) {
    try {
      const sentrySpan = this.Sentry.startInactiveSpan({
        name,
        op,
        parentSpan: parent || null,
        attributes: sanitizeSentryAttributes(attributes)
      });
      const context = readSpanContext(sentrySpan);
      if (context.traceId) this.traceIds.add(context.traceId);
      this.stats.spans_started += 1;
      return sentrySpan || null;
    } catch (err) {
      this.stats.errors.push(`startSpan: ${err?.message || 'unknown error'}`);
      return null;
    }
  }

  finishSpan(span, { status = 'ok', attributes = {}, errorType = null } = {}) {
    if (!span) return;
    try {
      const safe = sanitizeSentryAttributes(attributes);
      if (Object.keys(safe).length && typeof span.setAttributes === 'function') {
        span.setAttributes(safe);
      } else if (typeof span.setAttribute === 'function') {
        for (const [key, value] of Object.entries(safe)) span.setAttribute(key, value);
      }
      if (status === 'error' || errorType) {
        const type = errorType || 'UnknownError';
        if (typeof span.setAttribute === 'function') span.setAttribute('error.type', type);
        if (typeof span.setStatus === 'function') {
          span.setStatus({ code: SPAN_STATUS_ERROR, message: type });
        }
      }
    } catch (err) {
      this.stats.errors.push(`finishSpan: ${err?.message || 'unknown error'}`);
    } finally {
      try {
        span.end();
        this.stats.spans_finished += 1;
      } catch (err) {
        this.stats.errors.push(`endSpan: ${err?.message || 'unknown error'}`);
      }
    }
  }

  async flush(timeoutMs = 5000) {
    this.stats.flush_calls += 1;
    try {
      const ok = await this.Sentry.flush(timeoutMs);
      this.stats.last_flush_ok = Boolean(ok);
      return this.stats.last_flush_ok;
    } catch (err) {
      this.stats.last_flush_ok = false;
      this.stats.errors.push(`flush: ${err?.message || 'unknown error'}`);
      return false;
    }
  }

  snapshot() {
    return {
      sdk: '@sentry/node',
      dsn_configured: this.dsnConfigured,
      environment: this.environment,
      release: this.release,
      conversation_id: this.conversationId,
      spans_started: this.stats.spans_started,
      spans_finished: this.stats.spans_finished,
      flush_calls: this.stats.flush_calls,
      last_flush_ok: this.stats.last_flush_ok,
      telemetry_errors: [...this.stats.errors]
    };
  }
}

export function buildSentryInitOptions(env = process.env) {
  const sampleRate = Number(env.SENTRY_TRACES_SAMPLE_RATE ?? 1.0);
  const tracesSampleRate = Number.isFinite(sampleRate) ? Math.max(0, Math.min(1, sampleRate)) : 1.0;
  return {
    dsn: String(env.SENTRY_DSN || '').trim(),
    environment: env.SENTRY_ENVIRONMENT || 'development',
    release: env.SENTRY_RELEASE || DEFAULT_RELEASE,
    tracesSampleRate,
    // Explicit privacy controls: SDK v11 otherwise records GenAI inputs/outputs by default.
    sendDefaultPii: false,
    dataCollection: {
      genAI: { inputs: false, outputs: false }
    },
    // We only export the manual spans created by Assurance Infiltrator.
    integrations: [],
    debug: env.SENTRY_DEBUG === 'true'
  };
}

/**
 * Initialize Sentry only when SENTRY_DSN is present.
 * Returns null when tracing is not configured so MOCK/local runs remain local_only.
 */
export async function createSentryBridgeFromEnv(env = process.env, { SentryImpl = null, transport = undefined } = {}) {
  const dsn = String(env.SENTRY_DSN || '').trim();
  if (!dsn) return null;

  let Sentry = SentryImpl;
  if (!Sentry) {
    const mod = await import('@sentry/node');
    Sentry = mod.default && typeof mod.default.startInactiveSpan === 'function' ? mod.default : mod;
  }

  if (typeof Sentry.init !== 'function' || typeof Sentry.startInactiveSpan !== 'function') {
    throw new Error('Sentry SDK does not expose init/startInactiveSpan; cannot enable Sentry tracing.');
  }

  const options = buildSentryInitOptions({ ...env, SENTRY_DSN: dsn });
  if (transport) options.transport = transport;

  try {
    Sentry.init(options);
  } catch (err) {
    // Do not include the DSN in the error message.
    throw new Error(`Sentry.init failed: ${err?.message || 'unknown error'}`);
  }

  return new SentryBridge({
    Sentry,
    environment: options.environment,
    release: options.release
  });
}