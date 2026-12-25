#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCase, runGoldSuite } from './agent.js';
import { goldCases } from './libraries.js';
import { evaluateGoldCase } from '../eval/evaluate_standards.js';
import { createProviderFromEnv } from './provider.js';
import { createSentryBridgeFromEnv } from './sentry.js';
import { LocalTracer } from './telemetry.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  if (typeof process.loadEnvFile === 'function') process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  // No .env file: MOCK mode still works.
}

// P5: one authoritative deterministic evaluator for CLI and eval report (no second scoring path).
export function evaluateCase(caseDef, result) {
  return evaluateGoldCase(caseDef, result);
}

async function resolveSentry({ required = false, optional = false } = {}) {
  const hasDsn = Boolean(String(process.env.SENTRY_DSN || '').trim());
  if (!hasDsn) {
    if (required) {
      console.error('SENTRY_DSN is not set in .env; cannot enable Sentry tracing.');
      process.exitCode = 2;
    } else if (optional) {
      console.error('[telemetry] SENTRY_DSN not set — running local_only (no Sentry export).');
    }
    return null;
  }
  try {
    const bridge = await createSentryBridgeFromEnv(process.env);
    console.error(`[telemetry] Sentry tracing enabled (${bridge.environment}, ${bridge.release}).`);
    return bridge;
  } catch (err) {
    console.error(`[telemetry] Sentry init failed: ${err.message}`);
    if (required) process.exitCode = 2;
    return null;
  }
}

async function runGold(flags = []) {
  const sentry = flags.includes('--sentry')
    ? await resolveSentry({ required: true })
    : null;
  if (flags.includes('--sentry') && !sentry) return;
  const results = await runGoldSuite({ sentry });
  const outDir = path.join(ROOT, 'artifacts', 'runs');
  mkdirSync(outDir, { recursive: true });
  const rows = [];
  for (let i = 0; i < results.length; i++) {
    const caseDef = goldCases[i];
    const result = results[i];
    const evalResult = evaluateCase(caseDef, result);
    rows.push({ ...evalResult, result });
    writeFileSync(path.join(outDir, `${caseDef.id}.json`), JSON.stringify(result, null, 2));
    const status = evalResult.pass ? 'PASS' : 'FAIL';
    console.log(`${status}  ${caseDef.id.padEnd(3)}  ${caseDef.case_id.padEnd(9)}  ${result.verdict.decision.padEnd(18)}  ${result.verdict.primary_verdict}`);
    if (!evalResult.pass) {
      for (const m of evalResult.mismatches) console.log(`      - ${m.field}: expected ${JSON.stringify(m.expected)} got ${JSON.stringify(m.actual)}`);
    }
  }
  const passed = rows.filter((r) => r.pass).length;
  const summary = {
    suite: 'gold-12',
    generated_at: new Date().toISOString(),
    mode: 'MOCK_SCRIPTED_PROVIDER',
    sentry_enabled: Boolean(sentry),
    note: 'Offline deterministic harness. Real model calls are not exercised by this run. Sentry export is exercised only when --sentry is passed with SENTRY_DSN.',
    totals: { cases: rows.length, passed, failed: rows.length - passed },
    cases: rows.map(({ result, ...rest }) => ({
      ...rest,
      decision: result.verdict.decision,
      redline: result.verdict.redline,
      accounting_standards: result.verdict.accounting_standards,
      auditing_standards: result.verdict.auditing_standards,
      policy_ids: result.verdict.policy_ids,
      tool_spans: result.trace.spans.filter((s) => s.op === 'gen_ai.execute_tool').length
    }))
  };
  writeFileSync(path.join(ROOT, 'artifacts', 'gold_results.json'), JSON.stringify(summary, null, 2));
  console.log(`\nGold suite: ${passed}/${rows.length} passed. Artifacts written to artifacts/.`);
  if (passed !== rows.length) process.exitCode = 1;
}

async function runSentryCheck() {
  let bridge;
  try {
    bridge = await createSentryBridgeFromEnv(process.env);
  } catch (err) {
    console.error(`SENTRY_CHECK failed: ${err.message}`);
    process.exitCode = 1;
    return;
  }
  if (!bridge) {
    console.error('SENTRY_CHECK failed: SENTRY_DSN is not set in .env.');
    process.exitCode = 2;
    return;
  }
  const tracer = new LocalTracer({
    runId: `sentry_check_${Date.now()}`,
    mode: 'CHECK',
    conversationId: 'assurance-sentry-check',
    sentry: bridge
  });
  tracer.finish({ status: 'ok', decision: 'sentry_check' });
  const flushOk = await tracer.flush();
  const snapshot = tracer.snapshot();
  const output = {
    ok: Boolean(flushOk),
    release: snapshot.sentry?.release,
    environment: snapshot.sentry?.environment,
    sentry_trace_id: snapshot.sentry?.trace_id,
    spans_started: snapshot.sentry?.spans_started,
    flush_ok: snapshot.sentry?.last_flush_ok,
    telemetry: snapshot.telemetry,
    note: 'Connectivity probe only. Run a LIVE case with SENTRY_DSN to send model/tool/token traces.'
  };
  console.log(JSON.stringify(output, null, 2));
  if (!flushOk || snapshot.sentry?.telemetry_errors?.length) {
    if (snapshot.sentry?.telemetry_errors?.length) {
      console.error(snapshot.sentry.telemetry_errors.join('\n'));
    }
    process.exitCode = 1;
  }
}

async function main() {
  const [command, arg, ...flags] = process.argv.slice(2);
  if (command === 'gold') {
    await runGold(flags);
    return;
  }
  if (command === 'sentry-check') {
    await runSentryCheck();
    return;
  }
  if (command === 'run') {
    if (!arg) {
      console.error('Usage: node src/cli.js run <caseId> [--live] [--sentry] [--require-sentry]');
      process.exitCode = 2;
      return;
    }
    const caseDef = goldCases.find((c) => c.id.toLowerCase() === arg.toLowerCase() || c.case_id.toLowerCase() === arg.toLowerCase());
    if (!caseDef) {
      console.error(`Unknown case: ${arg}`);
      process.exitCode = 2;
      return;
    }
    let provider = null;
    const live = flags.includes('--live');
    const regressionFlag = flags.find((flag) => flag.startsWith('--regression='));
    const regression = regressionFlag ? regressionFlag.slice('--regression='.length) : null;
    if (regression && (live || regression !== 'standards-mix')) {
      console.error('Only the deterministic negative control --regression=standards-mix is supported, and never with --live.');
      process.exitCode = 2;
      return;
    }
    if (live) {
      provider = createProviderFromEnv(process.env);
      if (!provider) {
        console.error('LIVE mode requested but LLM_API_KEY / LLM_BASE_URL / LLM_MODEL are not set in .env.');
        process.exitCode = 2;
        return;
      }
    }
    const explicitSentry = flags.includes('--sentry') || flags.includes('--require-sentry');
    const sentry = explicitSentry || live
      ? await resolveSentry({ required: explicitSentry, optional: live && !explicitSentry })
      : null;
    if (explicitSentry && !sentry) return;
    const result = await runCase(caseDef, { provider, sentry, regression });
    const runDir = path.join(ROOT, 'runs', result.run_id);
    mkdirSync(runDir, { recursive: true });
    writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result, null, 2));
    const stateDoc = {
      schema_version: 'run_state_v1',
      run_id: result.run_id,
      case_id: result.case.id,
      claim_id: result.case.claim_id,
      mode: result.mode,
      created_at: result.created_at,
      status: result.verdict.auto_approve_blocked ? 'paused_for_review' : 'completed',
      verdict: result.verdict.decision,
      auto_approve_blocked: result.verdict.auto_approve_blocked,
      citations_verified: result.citation_verification?.all_standard_citations_verified === true,
      trace_id: result.trace?.sentry?.trace_id || null,
      next_step: 'Import result.json into ReviewDesk or export a review decision.'
    };
    writeFileSync(path.join(runDir, 'state.json'), JSON.stringify(stateDoc, null, 2));
    console.log(JSON.stringify(result, null, 2));
    console.error(`[run] artifacts written: runs/${result.run_id}/result.json + state.json`);
    return;
  }
  console.log('Usage:\n  node src/cli.js gold [--sentry]            Run the 12 gold cases offline (optional Sentry export)\n  node src/cli.js run <caseId> [--live] [--sentry]  Run one case; --live auto-enables Sentry when SENTRY_DSN is set\n  node src/cli.js sentry-check               Send a minimal connectivity trace to Sentry and flush it');
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}