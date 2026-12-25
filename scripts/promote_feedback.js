#!/usr/bin/env node
// Promote human review failures into regression candidates (P4.7).
// Course grounding (Xiaozhe Agent Course, Story lessons 39, 46):
// - A failure becomes useful only when it is bound to trace/eval evidence and attributed by a human.
// - User dissatisfaction or a model rejection is not automatically a test case; candidates need confirmation.
// - Feedback loop is not RLHF and not an auto-training pipeline.
// Accepted inputs: a validated review_decision_v1 bound to an audit_run_v1, and only decisions with
// decision === "reject" or "request_evidence" plus a non-empty note. Output: regression_candidates.jsonl.
// Every output record carries human_confirmation_required=true and human_confirmed=false.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateAuditRun, validateDecisionDocument } from '../review-desk/lib/schema.js';

const ACCEPTED_DECISIONS = new Set(['reject', 'request_evidence']);

function fnv1a(text, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function candidateId(decisionId, note) {
  return `fb_${fnv1a(`${decisionId}::${note}`)}${fnv1a(`${decisionId}::${note}`, 0x9e3779b9)}`;
}

export function promoteFeedback(auditRun, decisionDoc) {
  const runCheck = validateAuditRun(auditRun);
  const errors = [];
  if (!runCheck.ok) errors.push(...runCheck.errors.map((item) => `audit_run: ${item}`));
  const decisionCheck = validateDecisionDocument(decisionDoc, auditRun);
  if (!decisionCheck.ok) errors.push(...decisionCheck.errors.map((item) => `review_decision: ${item}`));
  if (errors.length > 0) return { ok: false, errors, candidates: [], skipped: { adopt: 0, missing_note: 0 } };

  const caseById = new Map((auditRun.cases || []).map((item) => [item.case_id, item]));
  const candidates = [];
  const seen = new Set();
  const skipped = { adopt: 0, missing_note: 0 };

  for (const decision of decisionDoc.decisions) {
    if (!ACCEPTED_DECISIONS.has(decision.decision)) {
      if (decision.decision === 'adopt') skipped.adopt += 1;
      continue;
    }
    const note = typeof decision.note === 'string' ? decision.note.trim() : '';
    if (!note) {
      skipped.missing_note += 1;
      continue;
    }
    const id = candidateId(decision.decision_id, note);
    if (seen.has(id)) continue;
    seen.add(id);

    const caseItem = caseById.get(decision.case_id) || {};
    const cv = caseItem.citation_verification || {};
    const traceId =
      typeof auditRun.sentry?.trace_id === 'string' && auditRun.sentry.trace_id.trim()
        ? auditRun.sentry.trace_id.trim()
        : null;

    candidates.push({
      schema_version: 'feedback_candidate_v1',
      candidate_id: id,
      source: 'review_decision_v1',
      run_id: auditRun.run_id,
      case_id: decision.case_id,
      decision_id: decision.decision_id,
      decision: decision.decision,
      note,
      evidence_requested: Array.isArray(decision.evidence_requested)
        ? decision.evidence_requested.map((item) => String(item).trim()).filter(Boolean)
        : [],
      reviewer: {
        role: decisionDoc.reviewer.role,
        display_name: decisionDoc.reviewer.display_name,
      },
      decided_at: decision.decided_at,
      run_mode: auditRun.mode,
      trace_id: traceId,
      case_snapshot: {
        claim_id: caseItem.claim_id || null,
        title: caseItem.claim?.title || null,
        verdict: caseItem.verdict || null,
        basis_status: caseItem.basis_status || null,
        review_reason_codes: Array.isArray(caseItem.review_reason_codes) ? caseItem.review_reason_codes : [],
        policy_refs: Array.isArray(caseItem.policy_refs) ? caseItem.policy_refs : [],
        accounting_refs: Array.isArray(caseItem.accounting_refs) ? caseItem.accounting_refs : [],
        audit_refs: Array.isArray(caseItem.audit_refs) ? caseItem.audit_refs : [],
        citation_verified: cv.all_standard_citations_verified === true,
        limitations: Array.isArray(caseItem.limitations) ? caseItem.limitations : [],
      },
      human_confirmation_required: true,
      human_confirmed: false,
    });
  }

  return { ok: true, errors: [], candidates, skipped };
}

export function toJsonl(candidates) {
  return candidates.map((item) => JSON.stringify(item)).join('\n') + (candidates.length ? '\n' : '');
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      args[token.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function runCli() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.run || !args.decision || !args.out) {
    console.error('Usage: node scripts/promote_feedback.js --run <audit_run.json> --decision <review_decision.json> --out <regression_candidates.jsonl>');
    process.exit(2);
  }

  const runPath = resolve(process.cwd(), args.run);
  const decisionPath = resolve(process.cwd(), args.decision);
  const outPath = resolve(process.cwd(), args.out);

  let auditRun;
  let decisionDoc;
  try {
    auditRun = JSON.parse(readFileSync(runPath, 'utf8'));
    decisionDoc = JSON.parse(readFileSync(decisionPath, 'utf8'));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, errors: [`Cannot read input JSON: ${error.message}`] }, null, 2));
    process.exit(1);
  }

  const result = promoteFeedback(auditRun, decisionDoc);
  if (!result.ok) {
    console.error(JSON.stringify({ ok: false, errors: result.errors, candidates: 0 }, null, 2));
    process.exit(1);
  }

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, toJsonl(result.candidates), 'utf8');
  console.log(
    JSON.stringify(
      {
        ok: true,
        run_id: auditRun.run_id,
        accepted: result.candidates.length,
        skipped_adopt: result.skipped.adopt,
        skipped_missing_note: result.skipped.missing_note,
        human_confirmation_required: true,
        out: outPath,
      },
      null,
      2
    )
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli();
}