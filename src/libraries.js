import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(HERE, '../data');

function readJson(name) {
  return JSON.parse(readFileSync(path.join(DATA_DIR, name), 'utf8'));
}

export const standardsDoc = readJson('standards.json');
export const policiesDoc = readJson('policies.json');
export const goldDoc = readJson('gold_cases.json');

export const standards = [...standardsDoc.accounting, ...standardsDoc.auditing];
export const policies = policiesDoc.policies;
export const goldCases = goldDoc.cases;

export function normalise(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function getStandard(id) {
  return standards.find((s) => s.id.toLowerCase() === String(id ?? '').toLowerCase()) || null;
}

export function getPolicy(id) {
  return policies.find((p) => p.id.toLowerCase() === String(id ?? '').toLowerCase()) || null;
}

/**
 * Controlled retrieval. Domain is mandatory and there is no cross-domain fallback.
 * If the query names a standard that is not in the requested domain library, the result is empty.
 */
export function retrieveStandard({ domain, query, top_k = 3 }) {
  if (!['accounting', 'auditing'].includes(domain)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_DOMAIN',
        message: 'domain must be "accounting" or "auditing"; cross-domain fallback is disabled.'
      },
      results: []
    };
  }

  const q = normalise(query);
  if (!q) {
    return { ok: false, error: { code: 'INVALID_QUERY', message: 'query must be a non-empty string.' }, results: [] };
  }

  const aliases = new Set();
  const explicitPattern = /\b(ifrs|ias|isa)\s*[-]?\s*(\d+)\b/gi;
  let match;
  while ((match = explicitPattern.exec(q))) {
    aliases.add(`${match[1].toUpperCase()} ${Number(match[2])}`);
  }

  if (aliases.size > 0) {
    const inDomain = [...aliases].filter((id) => {
      const std = getStandard(id);
      return std && std.domain === domain;
    });
    if (inDomain.length === 0) {
      const foundOtherDomain = [...aliases].some((id) => {
        const std = getStandard(id);
        return std && std.domain !== domain;
      });
      return {
        ok: true,
        results: [],
        reason: foundOtherDomain ? 'wrong_domain' : 'not_in_library',
        missing_standards: [...aliases],
        note: foundOtherDomain
          ? 'The named standard exists in another domain only; it must not be used as a basis in this slot.'
          : 'The named standard is not in the controlled library; do not substitute another standard.'
      };
    }
  }

  const scored = standards
    .filter((s) => s.domain === domain)
    .map((card) => {
      let score = 0;
      const idLower = card.id.toLowerCase();
      if (q.includes(idLower) || q.includes(idLower.replace(' ', ''))) score += 100;
      for (const keyword of card.keywords || []) {
        const k = normalise(keyword);
        if (k && q.includes(k)) score += 10;
      }
      return { card, score };
    })
    .filter((x) => x.score >= 10)
    .sort((a, b) => b.score - a.score || a.card.id.localeCompare(b.card.id));

  if (scored.length === 0) {
    return {
      ok: true,
      results: [],
      reason: 'no_strong_match',
      note: 'No controlled card matched strongly enough; return an insufficiency rather than guessing.'
    };
  }

  return {
    ok: true,
    results: scored.slice(0, Math.max(1, top_k)).map(({ card, score }) => ({
      id: card.id,
      domain: card.domain,
      title: card.title,
      paraphrase: card.paraphrase,
      not_for: card.not_for,
      source_url: card.source_url,
      text_type: card.text_type,
      score
    }))
  };
}

export function lookupPolicy({ policy_id, topic, top_k = 3 }) {
  if (policy_id) {
    const exact = getPolicy(policy_id);
    if (!exact) {
      return {
        ok: false,
        error: { code: 'POLICY_NOT_FOUND', message: `No company policy with id ${policy_id}.` },
        results: []
      };
    }
    return { ok: true, results: [{ ...exact, score: 100 }] };
  }

  const q = normalise(topic);
  if (!q) {
    return { ok: false, error: { code: 'INVALID_TOPIC', message: 'Provide policy_id or a non-empty topic.' }, results: [] };
  }

  const scored = policies
    .map((policy) => {
      let score = 0;
      if (q.includes(policy.id.toLowerCase())) score += 100;
      for (const keyword of policy.keywords || []) {
        const k = normalise(keyword);
        if (k && q.includes(k)) score += 10;
      }
      return { policy, score };
    })
    .filter((x) => x.score >= 10)
    .sort((a, b) => b.score - a.score || a.policy.id.localeCompare(b.policy.id));

  if (scored.length === 0) {
    return { ok: true, results: [], reason: 'no_policy_match', note: 'No company policy matched; do not invent one.' };
  }

  return {
    ok: true,
    results: scored.slice(0, Math.max(1, top_k)).map(({ policy, score }) => ({ ...policy, score }))
  };
}