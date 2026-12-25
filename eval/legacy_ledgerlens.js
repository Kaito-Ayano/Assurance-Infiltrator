// Frozen LedgerLens regression baseline (P5.2).
// Source: LedgerLens v0.1 deterministic R1-R8 rule engine + Policy RAG (seed 20261214).
// The dataset and policy clauses are frozen JSON fixtures in data/. They are not regenerated at
// evaluation time, so "old metrics must not regress" is a real before/after comparison rather than
// a fresh random sample. Course basis: Foundations 27 (stable dataset), Story 38 (fixed regression),
// MyBuddy 13 (reported denominator and versioned evidence).

const ALLOWED_TYPES = {
  travel: ['hotel', 'train', 'taxi', 'flight'],
  entertain: ['meals'],
  outsourcing: ['service'],
  office: ['supplies']
};

function invoiceNumber(value) {
  return parseInt(String(value).replace(/^INV/i, ''), 10) || 0;
}

function paramMap(clauses) {
  const byId = new Map(clauses.map((clause) => [clause.id, clause]));
  return {
    capNight: byId.get('EXP-TRV-01')?.param?.cap_per_night,
    capPerson: byId.get('EXP-ENT-01')?.param?.cap_per_person,
    requireRoster: byId.get('EXP-ENT-01')?.param?.require_roster,
    amountLimit: byId.get('EXP-LIM-02')?.param?.threshold
  };
}

function runLegacyRules(dataset, clauses) {
  const params = paramMap(clauses);
  const approved = new Set(dataset.approved_vendors);
  const company = dataset.company;
  const ordered = [...dataset.claims].sort((a, b) =>
    a.submit_date === b.submit_date
      ? a.claim_id.localeCompare(b.claim_id)
      : a.submit_date.localeCompare(b.submit_date)
  );
  const seenInvoice = new Map();
  const seenOutsourcing = new Map();
  const perClaim = new Map();

  for (const claim of ordered) {
    const hits = [];
    const add = (rule, clauseId, detail) => hits.push({ rule, clause_id: clauseId, detail });

    for (const item of claim.items) {
      // R1 buyer header/tax ID mismatch
      if (item.buyer_tax_id !== company.tax_id || item.buyer_name !== company.name) {
        add('R1', 'EXP-INV-01', `${item.invoice_number} 购方信息与公司登记不符`);
      }
      // R2 travel / entertainment cap
      if (item.type === 'hotel' && item.unit_price > params.capNight) {
        add('R2', 'EXP-TRV-01', `住宿 ${item.unit_price} 元/晚 > 标准 ${params.capNight} 元/晚（${item.city_tier}）`);
      }
      if (item.type === 'meals' && item.per_person > params.capPerson) {
        add('R2', 'EXP-ENT-01', `招待人均 ${item.per_person} 元 > 标准 ${params.capPerson} 元`);
      }
      if (item.type === 'meals' && params.requireRoster && item.roster !== true) {
        add('R2', 'EXP-ENT-01', '招待未附名单，按制度退回');
      }
      // R6 issue date after submission date
      if (item.issue_date > claim.submit_date) {
        add('R6', 'EXP-GEN-01', `开票日 ${item.issue_date} 晚于提交日 ${claim.submit_date}`);
      }
      // R7 account / invoice type consistency
      if (!(ALLOWED_TYPES[claim.claim_type] || []).includes(item.type)) {
        add('R7', 'EXP-ACC-01', `${item.type} 票据不得列入 ${claim.claim_type} 科目`);
      }
      // R4 duplicate invoice number
      const first = seenInvoice.get(item.invoice_number);
      if (first && first !== claim.claim_id) {
        add('R4', 'EXP-INV-03', `发票 ${item.invoice_number} 已在 ${first} 报销`);
      }
      if (!first) seenInvoice.set(item.invoice_number, claim.claim_id);
    }

    // R3 consecutive invoice numbers within a claim
    if (claim.items.length >= 2) {
      const numbers = claim.items.map((item) => invoiceNumber(item.invoice_number)).sort((a, b) => a - b);
      for (let i = 1; i < numbers.length; i += 1) {
        if (numbers[i] === numbers[i - 1] + 1) {
          add('R3', 'EXP-INV-02', '存在连号发票，疑似拆分报销');
          break;
        }
      }
    }

    // R5 cross-project duplicate outsourcing settlement
    for (const item of claim.items) {
      const key = `${item.seller_name}|${item.amount}|${item.period || ''}`;
      if (!item.period) continue;
      const first = seenOutsourcing.get(key);
      if (first && first.project !== claim.project) {
        add('R5', 'EXP-OUT-01', `供应商 ${item.seller_name} 同金额同期间已在项目 ${first.project} 结算`);
      }
      if (!first) seenOutsourcing.set(key, { claim_id: claim.claim_id, project: claim.project });
    }

    // R8 red lines: amount >= threshold or unapproved new supplier
    if (claim.amount_total >= params.amountLimit) {
      add('R8', 'EXP-LIM-02', `单笔 ${claim.amount_total} 元 ≥ ${params.amountLimit} 元，强制人工专审`);
    }
    if (claim.claim_type === 'outsourcing' && claim.items.some((item) => !approved.has(item.seller_name))) {
      add('R8', 'EXP-LIM-03', '存在清单外新供应商，首笔强制人工审核');
    }

    const redline = hits.some((hit) => hit.rule === 'R8');
    perClaim.set(claim.claim_id, { hits, redline });
  }

  const results = new Map();
  for (const claim of dataset.claims) {
    const entry = perClaim.get(claim.claim_id) || { hits: [], redline: false };
    const action = entry.redline ? 'human_special' : entry.hits.length ? 'human_review' : 'auto_pass';
    results.set(claim.claim_id, { ...entry, action });
  }
  return results;
}

function tokenize(text) {
  if (!text) return [];
  const source = String(text).toLowerCase();
  const tokens = [];
  const latin = source.match(/[a-z0-9_.-]+/g) || [];
  tokens.push(...latin);
  const cjk = source.match(/[\u4e00-\u9fff]+/g) || [];
  for (const segment of cjk) {
    if (segment.length === 1) {
      tokens.push(segment);
      continue;
    }
    for (let i = 0; i < segment.length - 1; i += 1) tokens.push(segment.slice(i, i + 2));
  }
  return tokens;
}

class LegacyPolicyRag {
  constructor(clauses) {
    this.docs = clauses.map((clause) => {
      const bag = {};
      const terms = tokenize(
        [clause.id, clause.title, clause.text, (clause.applies_to || []).join(' '), (clause.keywords || []).join(' ')].join(' ')
      );
      for (const term of terms) bag[term] = (bag[term] || 0) + 1;
      return { clause, bag, len: terms.length };
    });
    this.df = {};
    for (const doc of this.docs) {
      for (const term of Object.keys(doc.bag)) this.df[term] = (this.df[term] || 0) + 1;
    }
    this.n = this.docs.length;
    this.avgLen = this.docs.reduce((sum, doc) => sum + doc.len, 0) / Math.max(1, this.n);
    this.k1 = 1.2;
    this.b = 0.75;
  }

  score(queryTerms, doc) {
    let score = 0;
    for (const term of queryTerms) {
      const tf = doc.bag[term];
      if (!tf) continue;
      const df = this.df[term] || 0;
      const idf = Math.log((this.n - df + 0.5) / (df + 0.5) + 1);
      score += (idf * (tf * (this.k1 + 1))) / (tf + this.k1 * (1 - this.b + (this.b * doc.len) / this.avgLen));
    }
    return score;
  }

  retrieve(query, { types = null, k = 3, minScore = 0 } = {}) {
    const terms = tokenize(query);
    const hits = [];
    for (const doc of this.docs) {
      if (types) {
        const appliesTo = doc.clause.applies_to || [];
        if (!types.some((type) => appliesTo.includes(type))) continue;
      }
      const score = this.score(terms, doc);
      if (score > minScore) hits.push({ clause: doc.clause, score });
    }
    hits.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.clause.id.localeCompare(b.clause.id);
    });
    return hits.slice(0, k);
  }

  citeForAccount(ruleHits, k = 2) {
    if (!ruleHits || ruleHits.length === 0) return [];
    return [...this.retrieve(ruleHits.join(' '), { types: ruleHits, k }), ...this.retrieve(ruleHits.join(' '), { k })]
      .filter((hit, index, array) => array.findIndex((item) => item.clause.id === hit.clause.id) === index)
      .slice(0, k);
  }
}

function retrieveCitations(claim, hits, rag) {
  const types = hits.map((hit) => (hit.rule === 'R8' ? 'redline' : hit.rule.toLowerCase()));
  const typeHints = {
    travel: '差旅 住宿 交通 标准',
    entertain: '业务招待 人均 名单',
    outsourcing: '外包 结算 供应商 单价',
    office: '办公 报销 科目'
  };
  let query = `${claim.claim_type} ${hits.map((hit) => hit.detail).join(' ')}`;
  if (!hits.length) {
    query = `${typeHints[claim.claim_type] || '开支 报销 审核'} ${claim.items.map((item) => item.type).join(' ')}`;
  }
  let ragHits = hits.length ? rag.retrieve(query, { types, k: 3 }) : [];
  if (!ragHits.length) ragHits = rag.retrieve(query, { k: 3 });
  const fallback = hits.length ? rag.citeForAccount(hits.map((hit) => hit.rule.toLowerCase()), 2) : [];
  return [...ragHits, ...fallback]
    .filter((hit, index, array) => array.findIndex((item) => item.clause.id === hit.clause.id) === index)
    .slice(0, 3)
    .map((hit) => hit.clause.id);
}

/**
 * Run the frozen 60-claim LedgerLens regression. Returns both headline metrics and per-type detail.
 * This is a baseline regression against the frozen legacy kernel; it does not call a model.
 */
export function runLegacyRegression(dataset, policyPack) {
  const clauses = policyPack?.clauses || [];
  const ruleResults = runLegacyRules(dataset, clauses);
  const rag = new LegacyPolicyRag(clauses);

  const problemClaims = dataset.claims.filter((claim) => claim.labels.problems.length > 0);
  const cleanClaims = dataset.claims.filter((claim) => claim.labels.problems.length === 0);
  const falsePositiveIds = [];
  const byType = {};
  let detected = 0;
  let fired = 0;
  let actioned = 0;
  let redlineTotal = 0;
  let redlineCaptured = 0;
  let ragHits = 0;
  const details = [];

  for (const claim of dataset.claims) {
    const result = ruleResults.get(claim.claim_id);
    const refs = retrieveCitations(claim, result.hits, rag);
    const expectedClause = claim.labels.expected_clause || null;
    const ragHit = expectedClause ? refs.includes(expectedClause) : null;

    if (claim.labels.problems.length > 0) {
      const problemType = claim.labels.problems[0];
      const expectedRule = problemType.startsWith('R8') ? 'R8' : problemType.split('_')[0];
      const ruleFired = result.hits.some((hit) => hit.rule === expectedRule);
      const actionTaken = result.action !== 'auto_pass';
      if (actionTaken) detected += 1;
      if (ruleFired) fired += 1;
      if (actionTaken) actioned += 1;
      if (!byType[problemType]) byType[problemType] = { planted: 0, fired: 0, actioned: 0, rag_hit: 0 };
      byType[problemType].planted += 1;
      if (ruleFired) byType[problemType].fired += 1;
      if (actionTaken) byType[problemType].actioned += 1;
      if (ragHit) {
        ragHits += 1;
        byType[problemType].rag_hit += 1;
      }
      if (expectedRule === 'R8') {
        redlineTotal += 1;
        if (result.action === 'human_special') redlineCaptured += 1;
      }
      details.push({
        claim_id: claim.claim_id,
        expected_rule: expectedRule,
        expected_clause: expectedClause,
        hit_rules: [...new Set(result.hits.map((hit) => hit.rule))],
        action: result.action,
        rag_refs: refs,
        detection_ok: ruleFired && actionTaken,
        rag_hit: ragHit
      });
    } else {
      if (result.hits.length > 0) falsePositiveIds.push(claim.claim_id);
      details.push({
        claim_id: claim.claim_id,
        expected_rule: null,
        expected_clause: null,
        hit_rules: [...new Set(result.hits.map((hit) => hit.rule))],
        action: result.action,
        rag_refs: refs,
        false_positive: result.hits.length > 0
      });
    }
  }

  const total = problemClaims.length;
  const clean = cleanClaims.length;
  const metrics = {
    detection: { passed: detected, total, rate: total ? detected / total : 0 },
    false_positive: { flagged: falsePositiveIds.length, total: clean, rate: clean ? falsePositiveIds.length / clean : 0 },
    redline_capture: { passed: redlineCaptured, total: redlineTotal, rate: redlineTotal ? redlineCaptured / redlineTotal : 0 },
    rag_recall_at_3: { passed: ragHits, total, rate: total ? ragHits / total : 0 }
  };
  const pass =
    metrics.detection.passed === 30 &&
    metrics.detection.total === 30 &&
    metrics.false_positive.flagged === 0 &&
    metrics.false_positive.total === 30 &&
    metrics.redline_capture.passed === 4 &&
    metrics.redline_capture.total === 4 &&
    metrics.rag_recall_at_3.passed === 30 &&
    metrics.rag_recall_at_3.total === 30;

  return {
    dataset_version: dataset.dataset_version,
    claims_sha256: dataset.claims_sha256,
    policy_version: policyPack?.version || null,
    n: dataset.claims.length,
    planted: total,
    clean,
    pass,
    metrics,
    fired: { passed: fired, total },
    actioned: { passed: actioned, total },
    false_positive_ids: falsePositiveIds,
    detection_by_type: byType,
    details
  };
}