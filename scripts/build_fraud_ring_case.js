#!/usr/bin/env node
// Deterministic synthetic executive-fraud ring sample generator.
// Output:
//   fraud-case/sample/fraud_ring_case.json
//   fraud-case/sample/fraud_ring_case.js   (window.__FRAUD_CASE__)
// No real persons, companies, bank accounts or amounts are represented.
// The sample only demonstrates an alert -> triage -> controlled RAG -> plan draft -> human gate flow.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { retrieveStandard, lookupPolicy } from '../src/libraries.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outDir = join(root, 'fraud-case', 'sample');
mkdirSync(outDir, { recursive: true });

const SEED = 20261225;
const makeRng = (seed) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};
const rng = makeRng(SEED);
const round = (value, step) => Math.round(value / step) * step;
const money = (n) => `CNY ${n.toLocaleString('en-US')}`;

/* ---------- Reproducible selection of implicated internal leaders ---------- */
const CFO = {
  id: 'INT-01',
  name: 'Lin Zhao',
  display_name: 'Lin Zhao',
  title: 'Chief Financial Officer',
  short_title: 'CFO',
  category: 'internal_leader',
  implicated: true,
  role_in_ring: 'Authority node: manual override, approves large wires, suppresses escalation.',
  synthetic: true,
  evidence_refs: ['A-01', 'A-05', 'A-06'],
};

const OPTIONAL_LEADERS = [
  {
    id: 'INT-02', name: 'Zhou Qiming', title: 'VP Procurement & Supply Chain', short_title: 'VP PROCUREMENT',
    role_in_ring: 'Vendor gatekeeper: onboards Blackthorn without bid comparison or related-party declaration.',
    evidence_refs: ['A-01', 'A-06'],
  },
  {
    id: 'INT-03', name: 'Tang Yuxin', title: 'Treasury Manager', short_title: 'TREASURY MANAGER',
    role_in_ring: 'Execution node: splits advisory invoices and changes beneficiary details after approval.',
    evidence_refs: ['A-02', 'A-03'],
  },
  {
    id: 'INT-04', name: 'Wu Jiaming', title: 'General Manager, East Harbour Subsidiary', short_title: 'SUBSIDIARY GM',
    role_in_ring: 'Acceptance node: signs goods acceptance without receiving equipment; shares address with Clearwater.',
    evidence_refs: ['A-04', 'A-06'],
  },
  {
    id: 'INT-05', name: 'He Ruilin', title: 'Project Director, Growth Projects', short_title: 'PROJECT DIRECTOR',
    role_in_ring: 'Business sponsor: raises backdated change orders for Blackthorn equipment purchases.',
    evidence_refs: ['A-01', 'A-05', 'A-06'],
  },
  {
    id: 'INT-06', name: 'Shen Lu', title: 'Chief Accountant, Corporate Reporting', short_title: 'CHIEF ACCOUNTANT',
    role_in_ring: 'Reporting node: books advisory fees without deliverables and masks accrual reversals.',
    evidence_refs: ['A-02', 'A-06'],
  },
  {
    id: 'INT-07', name: 'Guo Yan', title: 'Head of Facilities & Real Estate', short_title: 'HEAD OF FACILITIES',
    role_in_ring: 'Lease sponsor: routes warehouse agency fee to Clearwater Logistics without tender.',
    evidence_refs: ['A-04'],
  },
  {
    id: 'INT-08', name: 'Cao Ming', title: 'Commercial Director, Equipment', short_title: 'COMMERCIAL DIRECTOR',
    role_in_ring: 'Evaluation node: signs single-source evaluation for Blackthorn equipment.',
    evidence_refs: ['A-01', 'A-06'],
  },
  {
    id: 'INT-09', name: 'Qiu Ran', title: 'Senior Finance Business Partner', short_title: 'FINANCE BP',
    role_in_ring: 'Budget node: releases budget after split approvals and tolerance overrides.',
    evidence_refs: ['A-02', 'A-05'],
  },
];

// Number of implicated internal leaders (including the CFO) is derived from the seeded RNG, not hard-coded.
const leaderCount = 4 + Math.floor(rng() * 3); // 4..6
const optionalCount = leaderCount - 1;
const shuffled = [...OPTIONAL_LEADERS];
for (let i = shuffled.length - 1; i > 0; i -= 1) {
  const j = Math.floor(rng() * (i + 1));
  [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
}
const chosenOptionals = shuffled.slice(0, optionalCount);
const ROLE_ORDER = ['VP PROCUREMENT', 'COMMERCIAL DIRECTOR', 'TREASURY MANAGER', 'FINANCE BP', 'CHIEF ACCOUNTANT', 'SUBSIDIARY GM', 'PROJECT DIRECTOR', 'HEAD OF FACILITIES'];
chosenOptionals.sort((a, b) => ROLE_ORDER.indexOf(a.short_title) - ROLE_ORDER.indexOf(b.short_title));
const internalLeaders = [CFO, ...chosenOptionals].map((l) => ({
  ...l,
  category: 'internal_leader',
  implicated: true,
  synthetic: true,
}));
const hasRole = (shortTitle) => internalLeaders.some((l) => l.short_title === shortTitle);
const byRole = (shortTitle) => internalLeaders.find((l) => l.short_title === shortTitle);

/* ---------- Reproducible synthetic wire amounts ---------- */
const splitAmount = round(185000 + rng() * 10000, 1000); // below CNY 200k CEO approval threshold, above CNY 50k CFO threshold
const wires = {
  blackthornA: round(4800000 + rng() * 200000, 10000),
  blackthornB: round(3200000 + rng() * 200000, 10000),
  blackthornC: round(2600000 + rng() * 200000, 10000),
  clearwater: round(1800000 + rng() * 100000, 10000),
  advisorySuccess: round(1200000 + rng() * 100000, 10000),
};
const kickbacks = {
  cfo: round(140000 + rng() * 20000, 10000),
  operations: round(85000 + rng() * 15000, 5000),
};

/* ---------- External parties and entities ---------- */
const external = [
  {
    id: 'EXT-01', name: 'Wei Shaokun', short_title: 'BENEFICIAL OWNER',
    title: 'Ultimate beneficial owner, Blackthorn Trading Ltd',
    category: 'external_person', implicated: true, synthetic: true,
    role_in_ring: 'Family link to CFO (spouse\u2019s brother); hidden control of a newly onboarded vendor.',
  },
  {
    id: 'EXT-02', name: 'Qiao Meiling', short_title: 'ADVISORY CONTROL',
    title: 'Controller, Harbour Bridge Advisory', category: 'external_person',
    implicated: true, synthetic: true,
    role_in_ring: 'External intermediary: routed split advisory invoices and suspected kickbacks.',
  },
  {
    id: 'ENT-01', name: 'Blackthorn Trading Ltd', short_title: 'BLACKTHORN', title: 'Synthetic shell vendor',
    category: 'external_entity', implicated: true, synthetic: true,
    role_in_ring: 'Onboarded in 46 days; receives large equipment prepayments without bid comparison or delivery evidence.',
  },
  {
    id: 'ENT-02', name: 'Harbour Bridge Advisory', short_title: 'HARBOUR BRIDGE', title: 'Synthetic advisory intermediary',
    category: 'external_entity', implicated: true, synthetic: true,
    role_in_ring: 'Issues three split advisory invoices below the CEO approval threshold.',
  },
  {
    id: 'ENT-03', name: 'Clearwater Logistics Ltd', short_title: 'CLEARWATER', title: 'Synthetic logistics agency',
    category: 'external_entity', implicated: true, synthetic: true,
    role_in_ring: 'Shares registered address and phone with Blackthorn; receives warehouse agency fee without tender.',
  },
  {
    id: 'ENT-00', name: 'Helix Harbour Treasury', short_title: 'HELIX TREASURY', title: 'Synthetic reporting entity treasury account',
    category: 'company', implicated: false, synthetic: true,
    role_in_ring: 'Originator of flagged outbound wires; not an implicated person.',
  },
];

/* ---------- Normalised layout coordinates for the ring graph ---------- */
const center = { x: 0.50, y: 0.47 };
CFO.x = center.x;
CFO.y = center.y;
const internalOrbit = internalLeaders.slice(1);
internalOrbit.forEach((node, idx) => {
  const angle = (-132 + (idx * 264) / Math.max(1, internalOrbit.length - 1)) * Math.PI / 180;
  node.x = center.x + Math.cos(angle) * 0.205;
  node.y = center.y + Math.sin(angle) * 0.205;
});
internalLeaders[0].x = center.x;
internalLeaders[0].y = center.y;
const externalNodes = external.filter((n) => n.category !== 'company');
const externalAngles = [-158, -55, 18, 88, 162, 205];
externalNodes.forEach((node, idx) => {
  const angle = externalAngles[idx % externalAngles.length] * Math.PI / 180;
  node.x = center.x + Math.cos(angle) * 0.405;
  node.y = center.y + Math.sin(angle) * 0.405 * 0.92;
});
const treasury = external.find((n) => n.id === 'ENT-00');
treasury.x = 0.50;
treasury.y = 0.94;

const nodes = [...internalLeaders, ...external];

/* ---------- Dates ---------- */
const dates = ['2026-11-18', '2026-11-26', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-09', '2026-12-12', '2026-12-16'];
const txIdBase = 'FR-TX';

const transactions = [
  {
    id: `${txIdBase}-01`, date: dates[0], from: 'ENT-00', to: 'ENT-01', counterparty: 'Blackthorn Trading Ltd',
    amount_cny: wires.blackthornA, channel: 'Bank wire', purpose_code: 'EQUIP-PREPAY',
    memo: 'Prepayment — smart warehouse equipment (no bid comparison on file)',
    flags: ['LARGE_OUTBOUND', 'NEW_VENDOR_UNDER_90D', 'NO_BID_COMPARISON'],
    alert_ids: ['A-01', 'A-05', 'A-06'], synthetic: true,
  },
  {
    id: `${txIdBase}-02`, date: dates[1], from: 'ENT-00', to: 'ENT-01', counterparty: 'Blackthorn Trading Ltd',
    amount_cny: wires.blackthornB, channel: 'Bank wire', purpose_code: 'EQUIP-FINAL',
    memo: 'Final equipment payment — acceptance report missing',
    flags: ['LARGE_OUTBOUND', 'MISSING_ACCEPTANCE'], alert_ids: ['A-01', 'A-06'], synthetic: true,
  },
  {
    id: `${txIdBase}-03`, date: dates[2], from: 'ENT-00', to: 'ENT-02', counterparty: 'Harbour Bridge Advisory',
    amount_cny: splitAmount, channel: 'Bank transfer', purpose_code: 'ADVISORY-P1',
    memo: 'Strategic consulting — phase 1 (invoice below CEO threshold)',
    flags: ['SPLIT_THRESHOLD', 'SHARED_BENEFICIARY'], alert_ids: ['A-02', 'A-03'], synthetic: true,
  },
  {
    id: `${txIdBase}-04`, date: dates[3], from: 'ENT-00', to: 'ENT-02', counterparty: 'Harbour Bridge Advisory',
    amount_cny: splitAmount, channel: 'Bank transfer', purpose_code: 'ADVISORY-P2',
    memo: 'Strategic consulting — phase 2 (same scope, 24 hours later)',
    flags: ['SPLIT_THRESHOLD', 'SHARED_BENEFICIARY'], alert_ids: ['A-02', 'A-03'], synthetic: true,
  },
  {
    id: `${txIdBase}-05`, date: dates[4], from: 'ENT-00', to: 'ENT-02', counterparty: 'Harbour Bridge Advisory',
    amount_cny: splitAmount, channel: 'Bank transfer', purpose_code: 'ADVISORY-P3',
    memo: 'Strategic consulting — phase 3 (same scope, 48 hours after phase 1)',
    flags: ['SPLIT_THRESHOLD', 'SHARED_BENEFICIARY'], alert_ids: ['A-02', 'A-03'], synthetic: true,
  },
  {
    id: `${txIdBase}-06`, date: dates[5], from: 'ENT-00', to: 'ENT-03', counterparty: 'Clearwater Logistics Ltd',
    amount_cny: wires.clearwater, channel: 'Bank wire', purpose_code: 'LEASE-AGENCY',
    memo: 'Warehouse lease agency fee — single-sourced; shared registered address',
    flags: ['SHARED_ADDRESS'], alert_ids: ['A-04'], synthetic: true,
  },
  {
    id: `${txIdBase}-07`, date: dates[6], from: 'ENT-00', to: 'ENT-01', counterparty: 'Blackthorn Trading Ltd',
    amount_cny: wires.blackthornC, channel: 'Bank wire', purpose_code: 'EQUIP-SUPP',
    memo: 'Supplemental equipment purchase — approved after hours via manual override',
    flags: ['LARGE_OUTBOUND', 'AFTER_HOURS_APPROVAL', 'OFF_POLICY_SPLIT'], alert_ids: ['A-01', 'A-05', 'A-06'], synthetic: true,
  },
  {
    id: `${txIdBase}-08`, date: dates[7], from: 'ENT-00', to: 'ENT-02', counterparty: 'Harbour Bridge Advisory',
    amount_cny: wires.advisorySuccess, channel: 'Bank wire', purpose_code: 'ADVISORY-SUCCESS',
    memo: 'Advisory success fee — no deliverable; beneficiary account changed twice',
    flags: ['SHARED_BENEFICIARY', 'CHANGED_BENEFICIARY'], alert_ids: ['A-03'], synthetic: true,
  },
];

const outboundTotal = transactions.reduce((sum, tx) => sum + tx.amount_cny, 0);
const kickbackTotal = kickbacks.cfo + kickbacks.operations;

/* ---------- Alerts ---------- */
const alerts = [
  {
    id: 'A-01', severity: 'HIGH', rule: 'LMR-01 · Large outbound remittance (config: single outbound >= CNY 2,000,000)',
    title: 'Large remittances to a vendor onboarded under 90 days ago',
    detail: `${money(wires.blackthornA)} + ${money(wires.blackthornB)} + ${money(wires.blackthornC)} sent to Blackthorn Trading Ltd without bid comparison; 46 days elapsed between vendor creation and first wire.`,
    transaction_ids: ['FR-TX-01', 'FR-TX-02', 'FR-TX-07'],
    node_ids: ['INT-01', 'INT-02', 'INT-05', 'ENT-01', 'EXT-01'].filter((id) => nodes.some((n) => n.id === id)),
    edge_ids: ['E-BLACKTHORN', 'E-CFO-EXT01', 'E-PROC-BLACKTHORN'],
    routed_to: ['Internal Audit', 'Risk & Compliance'],
    synthetic: true,
  },
  {
    id: 'A-02', severity: 'HIGH', rule: 'DC-APPR-01 §3.4 · Split approval threshold (config: 3 invoices in 72h, each < CNY 200,000)',
    title: 'Three split advisory invoices kept below the CEO approval threshold',
    detail: `Three transfers of ${money(splitAmount)} to Harbour Bridge Advisory within 72 hours total ${money(splitAmount * 3)}; single consolidated commitment would require CEO approval.`,
    transaction_ids: ['FR-TX-03', 'FR-TX-04', 'FR-TX-05'],
    node_ids: ['INT-01', 'INT-03', 'ENT-02', 'EXT-02'].filter((id) => nodes.some((n) => n.id === id)),
    edge_ids: ['E-ADVISORY', 'E-TREAS-ADVISORY'],
    routed_to: ['Internal Audit', 'Risk & Compliance'],
    synthetic: true,
  },
  {
    id: 'A-03', severity: 'HIGH', rule: 'KYC-REL-02 · Shared beneficiary account / late beneficiary change',
    title: 'Shared beneficiary account and repeated post-approval payee changes',
    detail: 'Harbour Bridge Advisory uses the same settlement account tail as Blackthorn Trading Ltd; payee details changed twice after treasury approval.',
    transaction_ids: ['FR-TX-03', 'FR-TX-04', 'FR-TX-05', 'FR-TX-08'],
    node_ids: ['INT-03', 'ENT-02', 'ENT-01', 'EXT-02'].filter((id) => nodes.some((n) => n.id === id)),
    edge_ids: ['E-ADVISORY', 'E-EXT02-ADVISORY'],
    routed_to: ['Internal Audit', 'Risk & Compliance'],
    synthetic: true,
  },
  {
    id: 'A-04', severity: 'MEDIUM', rule: 'KYC-REL-03 · Shared registered address and phone',
    title: 'Clearwater Logistics shares registered address with Blackthorn Trading',
    detail: 'Both vendors list the same registered office and contact number; Clearwater received a single-sourced warehouse agency fee.',
    transaction_ids: ['FR-TX-06'],
    node_ids: ['INT-04', 'ENT-03', 'ENT-01'].filter((id) => nodes.some((n) => n.id === id)),
    edge_ids: ['E-CLEARWATER', 'E-ENT01-ENT03'],
    routed_to: ['Internal Audit', 'Risk & Compliance'],
    synthetic: true,
  },
  {
    id: 'A-05', severity: 'HIGH', rule: 'APPR-OVR-01 · Emergency / after-hours manual override',
    title: 'After-hours manual override approved a CNY 2.6M+ supplemental purchase',
    detail: 'The supplemental equipment wire was released at 23:41 under emergency override; no bid comparison and no board-planned capex line exist.',
    transaction_ids: ['FR-TX-01', 'FR-TX-07'],
    node_ids: ['INT-01', 'INT-05', 'ENT-01'].filter((id) => nodes.some((n) => n.id === id)),
    edge_ids: ['E-BLACKTHORN', 'E-CFO-EXT01'],
    routed_to: ['Internal Audit', 'Risk & Compliance'],
    synthetic: true,
  },
  {
    id: 'A-06', severity: 'HIGH', rule: 'REL-DECL-01 · Missing related-party declaration and delivery evidence',
    title: 'Undisclosed family / control link and missing goods acceptance',
    detail: 'No related-party declaration exists for the CFO family link to Blackthorn\u2019s beneficial owner; all three Blackthorn wires lack goods acceptance evidence.',
    transaction_ids: ['FR-TX-01', 'FR-TX-02', 'FR-TX-07'],
    node_ids: ['INT-01', 'INT-02', 'INT-04', 'INT-05', 'INT-06', 'ENT-01', 'EXT-01', 'ENT-02'].filter((id) => nodes.some((n) => n.id === id)),
    edge_ids: ['E-CFO-EXT01', 'E-CFO-EXT02', 'E-ENT01-ENT03'],
    routed_to: ['Internal Audit', 'Risk & Compliance', 'Audit Committee'],
    synthetic: true,
  },
];

/* ---------- Ring edges ---------- */
const edges = [];
const addEdge = (edge) => edges.push({ ...edge, synthetic: true });

// Internal collusion star around the CFO.
for (const leader of internalLeaders.slice(1)) {
  addEdge({
    id: `E-CFO-${leader.id}`, source: 'INT-01', target: leader.id,
    type: 'internal_collusion', label: 'Authority link / override coordination',
    detail: `${leader.name} (${leader.title}) and the CFO coordinated approvals outside the delegated authority matrix.`,
    evidence_refs: [...new Set([...leader.evidence_refs, 'A-05'])], weight: 2,
  });
}
// Operational chain between adjacent selected internal leaders.
for (let i = 1; i < internalLeaders.length - 1; i += 1) {
  const a = internalLeaders[i];
  const b = internalLeaders[i + 1];
  addEdge({
    id: `E-CHAIN-${a.id}-${b.id}`, source: a.id, target: b.id,
    type: 'internal_collusion', label: 'Operational hand-off',
    detail: `${a.short_title} handed the exception to ${b.short_title} without independent review; approvals and execution were not sufficiently separated.`,
    evidence_refs: ['A-01', 'A-02', 'A-05'], weight: 1,
  });
}

// External links.
addEdge({
  id: 'E-CFO-EXT01', source: 'INT-01', target: 'EXT-01', type: 'external_relation',
  label: 'Undisclosed family link (spouse\u2019s brother)',
  detail: 'CFO and Blackthorn\u2019s beneficial owner are linked by marriage; no related-party declaration was filed before vendor onboarding.',
  evidence_refs: ['A-06'], weight: 3, amount_cny: null, subtype: 'family_and_hidden_control',
});
addEdge({
  id: 'E-CFO-EXT02', source: 'INT-01', target: 'EXT-02', type: 'external_relation',
  label: `Suspected kickback channel · ${money(kickbacks.cfo)}`,
  detail: `Synthetic bank records show a transfer of ${money(kickbacks.cfo)} from an external account linked to Harbour Bridge Advisory to an account controlled by the CFO; treated as suspected, not proven.`,
  evidence_refs: ['A-02', 'A-03'], weight: 3, amount_cny: kickbacks.cfo, subtype: 'kickback_suspected',
});
addEdge({
  id: 'E-EXT02-ADVISORY', source: 'EXT-02', target: 'ENT-02', type: 'external_relation',
  label: 'Control of advisory intermediary', detail: 'Qiao Meiling is the registered controller of Harbour Bridge Advisory.',
  evidence_refs: ['A-02', 'A-03'], weight: 2, subtype: 'control',
});
addEdge({
  id: 'E-EXT01-BLACKTHORN', source: 'EXT-01', target: 'ENT-01', type: 'external_relation',
  label: 'Nominee beneficial ownership', detail: 'Wei Shaokun holds beneficial ownership through a nominee shareholder.',
  evidence_refs: ['A-06'], weight: 2, subtype: 'control',
});
addEdge({
  id: 'E-ENT01-ENT03', source: 'ENT-01', target: 'ENT-03', type: 'external_relation',
  label: 'Shared registered address and phone', detail: 'Blackthorn and Clearwater share a registered office and contact number.',
  evidence_refs: ['A-04'], weight: 2, subtype: 'shared_address',
});
addEdge({
  id: 'E-EXT01-EXT02', source: 'EXT-01', target: 'EXT-02', type: 'external_relation',
  label: 'Co-director of a third dormant entity', detail: 'Registry records list both external individuals as directors of the same dormant entity.',
  evidence_refs: ['A-03', 'A-04'], weight: 1, subtype: 'common_director',
});

// Role-specific external links.
if (hasRole('VP PROCUREMENT')) {
  addEdge({
    id: 'E-PROC-BLACKTHORN', source: byRole('VP PROCUREMENT').id, target: 'ENT-01', type: 'external_relation',
    label: 'Vendor onboarding bypass', detail: 'Procurement waived the three-quote requirement and accepted a related-party declaration marked "none".',
    evidence_refs: ['A-01', 'A-06'], weight: 2, subtype: 'vendor_override',
  });
}
if (hasRole('TREASURY MANAGER')) {
  addEdge({
    id: 'E-TREAS-ADVISORY', source: byRole('TREASURY MANAGER').id, target: 'ENT-02', type: 'external_relation',
    label: 'Split wire execution / beneficiary change', detail: 'Treasury split the advisory commitment into three sub-threshold wires and altered payee details after approval.',
    evidence_refs: ['A-02', 'A-03'], weight: 2, subtype: 'payment_execution',
  });
}
if (hasRole('SUBSIDIARY GM')) {
  addEdge({
    id: 'E-SUB-CLEARWATER', source: byRole('SUBSIDIARY GM').id, target: 'ENT-03', type: 'external_relation',
    label: 'Shared address / acceptance without delivery', detail: 'Subsidiary GM signed acceptance for equipment not delivered and shares a registered address with Clearwater Logistics.',
    evidence_refs: ['A-04', 'A-06'], weight: 2, subtype: 'shared_address',
  });
}
if (hasRole('PROJECT DIRECTOR')) {
  addEdge({
    id: 'E-PROJ-BLACKTHORN', source: byRole('PROJECT DIRECTOR').id, target: 'ENT-01', type: 'external_relation',
    label: 'Backdated change orders', detail: 'Project Director raised three change orders after the equipment payments were released.',
    evidence_refs: ['A-01', 'A-05', 'A-06'], weight: 2, subtype: 'change_order',
  });
}
if (hasRole('CHIEF ACCOUNTANT')) {
  addEdge({
    id: 'E-ACC-ADVISORY', source: byRole('CHIEF ACCOUNTANT').id, target: 'ENT-02', type: 'external_relation',
    label: 'Advisory fees booked without deliverables', detail: 'Chief Accountant recorded advisory expense accruals without statements of work, and reversed the accrual after quarter-end.',
    evidence_refs: ['A-02', 'A-06'], weight: 2, subtype: 'journal_override',
  });
}
if (hasRole('COMMERCIAL DIRECTOR')) {
  addEdge({
    id: 'E-COMM-BLACKTHORN', source: byRole('COMMERCIAL DIRECTOR').id, target: 'ENT-01', type: 'external_relation',
    label: 'Single-source evaluation', detail: 'Commercial Director signed a single-source evaluation for Blackthorn without market comparison.',
    evidence_refs: ['A-01'], weight: 2, subtype: 'vendor_override',
  });
}
if (hasRole('HEAD OF FACILITIES')) {
  addEdge({
    id: 'E-FAC-CLEARWATER', source: byRole('HEAD OF FACILITIES').id, target: 'ENT-03', type: 'external_relation',
    label: 'Lease agency without tender', detail: 'Facilities routed the warehouse agency fee to Clearwater without tender or market benchmark.',
    evidence_refs: ['A-04'], weight: 2, subtype: 'lease_override',
  });
}
if (hasRole('FINANCE BP')) {
  addEdge({
    id: 'E-FBP-ADVISORY', source: byRole('FINANCE BP').id, target: 'ENT-02', type: 'external_relation',
    label: 'Budget release under split approvals', detail: 'Finance Business Partner released budget for split advisory invoices with tolerance overrides.',
    evidence_refs: ['A-02', 'A-05'], weight: 2, subtype: 'budget_override',
  });
}
// A second suspected kickback edge to a selected operational leader when available.
const kickbackRecipient = internalLeaders.find((l) => !['CFO', 'TREASURY MANAGER'].includes(l.short_title));
if (kickbackRecipient) {
  addEdge({
    id: 'E-EXT02-KICKBACK2', source: 'EXT-02', target: kickbackRecipient.id, type: 'external_relation',
    label: `Suspected kickback · ${money(kickbacks.operations)}`,
    detail: `Synthetic records show ${money(kickbacks.operations)} routed from Harbour Bridge Advisory to an account linked to ${kickbackRecipient.name}; treated as a lead for inquiry, not a finding.`,
    evidence_refs: ['A-02', 'A-06'], weight: 2, amount_cny: kickbacks.operations, subtype: 'kickback_suspected',
  });
}

// Aggregate fund-flow edges from the synthetic treasury node to external counterparties.
const flowsByTarget = new Map();
for (const tx of transactions) {
  if (!flowsByTarget.has(tx.to)) flowsByTarget.set(tx.to, { amount: 0, tx: [] });
  const bucket = flowsByTarget.get(tx.to);
  bucket.amount += tx.amount_cny;
  bucket.tx.push(tx.id);
}
const flowIdByTarget = {
  'ENT-01': 'E-FLOW-BLACKTHORN',
  'ENT-02': 'E-FLOW-ADVISORY',
  'ENT-03': 'E-FLOW-CLEARWATER',
};
for (const [target, bucket] of flowsByTarget.entries()) {
  const targetNode = nodes.find((n) => n.id === target);
  addEdge({
    id: flowIdByTarget[target] || `E-FLOW-${target}`,
    source: 'ENT-00', target, type: 'fund_flow',
    label: `${money(bucket.amount)} aggregate outbound wires`,
    detail: `${bucket.tx.length} flagged wire(s) totalling ${money(bucket.amount)} to ${targetNode?.name || target}. Suspected, for investigation planning only.`,
    evidence_refs: alerts.filter((a) => a.transaction_ids.some((id) => bucket.tx.includes(id))).map((a) => a.id),
    weight: 3, amount_cny: bucket.amount, transaction_ids: bucket.tx,
  });
}

/* ---------- Legal RAG cards (verified via PRC legal database search, 2026-12-25) ---------- */
// Sanitize alert references against the generated graph so the UI never points to a missing node/edge.
const allEdgeIds = new Set(edges.map((e) => e.id));
const allNodeIds = new Set(nodes.map((n) => n.id));
for (const alert of alerts) {
  let edgeIds = alert.edge_ids.filter((id) => allEdgeIds.has(id));
  if (edgeIds.length === 0) {
    edgeIds = edges.filter((e) => (e.evidence_refs || []).includes(alert.id)).map((e) => e.id);
  }
  alert.edge_ids = [...new Set(edgeIds)];
  alert.node_ids = [...new Set(alert.node_ids.filter((id) => allNodeIds.has(id)))];
  if (alert.node_ids.length === 0) {
    alert.node_ids = [...new Set(alert.edge_ids.flatMap((id) => {
      const edge = edges.find((e) => e.id === id);
      return edge ? [edge.source, edge.target] : [];
    }))];
  }
}

const companyLawSrc = 'https://www.gov.cn/yaowen/liebiao/202312/content_6923395.htm'; // PRC Company Law (2023 revision), official full text
const accountingLawSrc = 'https://kjs.mof.gov.cn/zhengcefabu/202408/t20240812_3941615.htm'; // PRC Accounting Law (2024 amendment), MOF full text
const amlLawSrc = 'https://www.gov.cn/yaowen/liebiao/202411/content_6985765.htm'; // PRC Anti-Money Laundering Law (2024 revision), official full text
const nasSrc = 'https://www.audit.gov.cn/gdnps/html/content.jsp?id=141164'; // PRC National Audit Standards (Order No. 8), official text
const lawCards = [
  {
    id: 'LAW-CL-22', source_type: 'law', slot: 'LAW', instrument: 'PRC Company Law (2023 revision)',
    article: 'Article 22', source_url: companyLawSrc, verified_via: 'official gazette / official website · verified 2026-12-25',
    en_paraphrase: 'Controlling shareholders, actual controllers, directors, supervisors and senior managers must not use related-party relationships to harm company interests; loss caused is subject to compensation.',
    relevance: 'CFO family/control link to a vendor; possible related-party harm.',
  },
  {
    id: 'LAW-CL-180', source_type: 'law', slot: 'LAW', instrument: 'PRC Company Law (2023 revision)',
    article: 'Article 180', source_url: companyLawSrc, verified_via: 'official gazette / official website · verified 2026-12-25',
    en_paraphrase: 'Directors, supervisors and senior managers owe duties of loyalty and diligence: avoid conflicts, do not abuse authority for improper benefit, and exercise reasonable care for the company\u2019s best interests.',
    relevance: 'Conduct of the CFO and other implicated leaders.',
  },
  {
    id: 'LAW-CL-181', source_type: 'law', slot: 'LAW', instrument: 'PRC Company Law (2023 revision)',
    article: 'Article 181', source_url: companyLawSrc, verified_via: 'official gazette / official website · verified 2026-12-25',
    en_paraphrase: 'Directors, supervisors and senior managers are prohibited from misappropriating company property or funds, taking bribes/illegal income, or accepting commissions for themselves in company transactions.',
    relevance: 'Suspected kickbacks and diversion of funds; inquiry lead only.',
  },
  {
    id: 'LAW-CL-182', source_type: 'law', slot: 'LAW', instrument: 'PRC Company Law (2023 revision)',
    article: 'Article 182', source_url: companyLawSrc, verified_via: 'official gazette / official website · verified 2026-12-25',
    en_paraphrase: 'A director, supervisor or senior manager entering a contract/transaction with the company must report it and obtain board or shareholder resolution; this extends to close relatives and entities they directly or indirectly control.',
    relevance: 'Undisclosed family/control link around Blackthorn and related vendors.',
  },
  {
    id: 'LAW-AL-5', source_type: 'law', slot: 'LAW', instrument: 'PRC Accounting Law (2024 amendment)',
    article: 'Article 5', source_url: accountingLawSrc, verified_via: 'official gazette / official website · verified 2026-12-25',
    en_paraphrase: 'No entity or individual may instruct, induce or coerce accounting staff to forge or alter accounting documents/books or to provide false financial reports.',
    relevance: 'Missing delivery/acceptance evidence and suspected false accounting entries.',
  },
  {
    id: 'LAW-AL-9', source_type: 'law', slot: 'LAW', instrument: 'PRC Accounting Law (2024 amendment)',
    article: 'Article 9', source_url: accountingLawSrc, verified_via: 'official gazette / official website · verified 2026-12-25',
    en_paraphrase: 'Accounting must reflect actual economic transactions; no false transactions or records may be used.',
    relevance: 'Equipment payments lacking delivery evidence; advisory fees lacking deliverables.',
  },
  {
    id: 'LAW-AL-25', source_type: 'law', slot: 'LAW', instrument: 'PRC Accounting Law (2024 amendment)',
    article: 'Article 25', source_url: accountingLawSrc, verified_via: 'official gazette / official website · verified 2026-12-25',
    en_paraphrase: 'Entities must maintain internal accounting supervision: separation of authorisation, execution, recording and custody; mutual oversight over major investments, asset disposals and fund movements; periodic internal audit of accounting materials.',
    relevance: 'Segregation-of-duties failures across approvals, treasury and acceptance.',
  },
  {
    id: 'LAW-AML-35', source_type: 'law', slot: 'LAW', instrument: 'PRC Anti-Money Laundering Law (2024 revision)',
    article: 'Article 35', source_url: amlLawSrc, verified_via: 'official gazette / official website · verified 2026-12-25',
    en_paraphrase: 'Financial institutions must implement large-transaction and suspicious-transaction reporting to the AML monitoring and analysis centre. The reporting obligation belongs to financial institutions; internal escalation must not masquerade as a regulatory filing.',
    relevance: 'Boundary note: internal risk escalation may inform bank liaison but cannot replace statutory AML reporting.',
  },
  {
    id: 'LAW-NAS-61', source_type: 'law', slot: 'LAW', instrument: 'PRC National Audit Standards (Audit Office Order No. 8)',
    article: 'Article 61', source_url: nasSrc, verified_via: 'official gazette / official website · verified 2026-12-25',
    en_paraphrase: 'When understanding internal control, auditors may examine control environment, risk assessment, control activities (including segregation of duties, authorisation, asset protection, budgeting and performance review), information and communication, and monitoring of controls.',
    relevance: 'Framework for control-gap review and remediation plan.',
  },
];

/* ---------- Controlled standards / policy retrieval (reuse project library) ---------- */
function requireResults(result, label) {
  if (!result || !result.ok || !result.results || result.results.length === 0) {
    throw new Error(`${label} retrieval returned no usable cards; the synthetic sample must not invent a citation.`);
  }
  return result.results;
}
const acctRelated = requireResults(retrieveStandard({
  domain: 'accounting', query: 'IAS 24 related party disclosure key management personnel common director significant influence related party transaction', top_k: 2,
}), 'IAS 24');
const acctImpair = requireResults(retrieveStandard({
  domain: 'accounting', query: 'IAS 36 impairment indicators recoverable amount carrying amount asset impairment', top_k: 1,
}), 'IAS 36');
const auditCardsRaw = requireResults(retrieveStandard({
  domain: 'auditing', query: 'ISA 240 fraud management override journal entry testing ISA 550 related parties undisclosed shared address ISA 500 audit evidence ISA 230 audit documentation', top_k: 4,
}), 'auditing standards');

const accountingCards = [...acctRelated, ...acctImpair].map((card) => ({
  id: card.id, source_type: 'accounting_standard', slot: 'ACCOUNTING', title: card.title,
  en_paraphrase: card.paraphrase, source_url: card.source_url, text_type: card.text_type,
  relevance: card.id === 'IAS 24'
    ? 'Disclosure and related-party identification around the CFO/vendor link.'
    : 'Impairment indicators for prepayments to a vendor with no delivery evidence.',
}));
const auditingCards = auditCardsRaw.map((card) => ({
  id: card.id, source_type: 'auditing_standard', slot: 'AUDITING', title: card.title,
  en_paraphrase: card.paraphrase, source_url: card.source_url, text_type: card.text_type,
  relevance: card.id === 'ISA 240' ? 'Management override, journal entries, significant unusual transactions.'
    : card.id === 'ISA 550' ? 'Undisclosed related parties, shared addresses, unusual payment terms.'
      : card.id === 'ISA 500' ? 'Sufficiency and appropriateness of evidence for the inquiry plan.'
        : 'Documentation of work performed, evidence and conclusions.',
}));

const policyIds = ['DC-APPR-01', 'DC-VENDOR-01', 'DC-DOC-01', 'DC-REDLINE-01'];
const policyCards = policyIds.map((id) => {
  const res = lookupPolicy({ policy_id: id });
  const policy = requireResults(res, id)[0];
  return {
    id: policy.id, source_type: 'internal_policy', slot: 'POLICY', title: policy.title, version: policy.version,
    sections: policy.sections.slice(0, 4), source_url: policy.source_url, text_type: policy.text_type,
    relevance: id === 'DC-APPR-01' ? 'Approval matrix and prohibition on splitting commitments.'
      : id === 'DC-VENDOR-01' ? 'Supplier onboarding, conflicts and related-party declarations.'
        : id === 'DC-DOC-01' ? 'Accrual and document controls; missing acceptance evidence.'
          : 'Four corporate red lines: override, split, conflict, false records.',
  };
});

const citationIds = [
  ...lawCards.map((c) => c.id),
  ...accountingCards.map((c) => c.id),
  ...auditingCards.map((c) => c.id),
  ...policyCards.map((c) => c.id),
];

/* ---------- Deterministic route / plan ---------- */
const workflow = {
  note: 'Deterministic rule route (TaskPlanner / RoutePlan), not a machine-learned decision-tree model. Every branch is visible and can be audited.',
  steps: [
    {
      id: 'W-01', key: 'alert', label: 'Large / split remittance alert', actor: 'Transaction monitoring (synthetic)',
      status: 'COMPLETE', output: `${alerts.length} alerts raised`,
      detail: 'Internal monitoring rules LMR-01, DC-APPR-01 §3.4 and KYC-REL flags matched eight synthetic outbound wires.',
    },
    {
      id: 'W-02', key: 'triage', label: 'Route to Internal Audit + Risk', actor: 'Rules gate',
      status: 'COMPLETE', output: 'HIGH-RISK · HUMAN REVIEW ROUTE',
      detail: 'Triage checks red-line flags, evidence gaps and related-party indicators, then routes the file to Internal Audit and Risk & Compliance.',
    },
    {
      id: 'W-03', key: 'rag', label: 'Controlled four-domain RAG', actor: 'Retrieval layer',
      status: 'COMPLETE', output: `${citationIds.length} cited cards (LAW · ACCOUNTING · AUDITING · POLICY)`,
      detail: 'Law cards, accounting standards, auditing standards and internal policies are retrieved in separate slots; a missing slot is recorded as an evidence gap, not filled by a guess.',
    },
    {
      id: 'W-04', key: 'plan', label: 'Draft investigation plan', actor: 'AI planner (scripted mock)',
      status: 'COMPLETE', output: 'DRAFT PLAN · 7 workstreams',
      detail: 'The planner drafts objectives, scope, evidence requests, interviews and guardrails, and attaches citation IDs to each task.',
    },
    {
      id: 'W-05', key: 'human', label: 'Human approval gate', actor: 'Chief Audit Executive / Audit Committee',
      status: 'WAITING', output: 'PENDING HUMAN APPROVAL',
      detail: 'The AI submits a draft only. It cannot approve, accuse, freeze accounts, contact external parties or publish names.',
    },
  ],
  decision_path: [
    {
      id: 'D-01',
      question: 'Do the wire patterns cross internal red lines or approval limits?',
      rule: 'LMR-01 large outbound + DC-APPR-01 §3.4 split-threshold pattern + KYC relationship flags',
      outcome: 'YES — HIGH-RISK ROUTE',
      basis: ['A-01', 'A-02', 'A-05', 'DC-APPR-01', 'DC-REDLINE-01'],
    },
    {
      id: 'D-02',
      question: 'Do we have enough to conclude misconduct or only enough to investigate?',
      rule: 'Evidence gap check (ISA 240 / ISA 500 / ISA 550)',
      outcome: 'PLAN DRAFT ONLY — preserve evidence; no conclusion of guilt',
      basis: ['A-03', 'A-04', 'A-06', 'ISA 240', 'ISA 500', 'ISA 550'],
    },
    {
      id: 'D-03',
      question: 'Can the system approve the plan or take enforcement action?',
      rule: 'Human-gate policy; AI submits a draft, humans decide',
      outcome: 'NO — route to Chief Audit Executive / Audit Committee',
      basis: ['W-05', 'DC-APPR-01', 'LAW-AML-35 boundary'],
    },
  ],
};

const rag = {
  query_plan: {
    law: 'PRC Company Law 2023 (related party, loyalty/diligence), PRC Accounting Law 2024 (actual transactions, internal accounting supervision), PRC AML Law 2024 (reporting boundary), PRC National Audit Standards (internal control).',
    accounting: 'IAS 24 related party disclosure and IAS 36 impairment indicators.',
    auditing: 'ISA 240 fraud/management override, ISA 550 related parties, ISA 500 audit evidence, ISA 230 documentation.',
    policy: 'DC-APPR-01 approval matrix, DC-VENDOR-01 supplier onboarding, DC-DOC-01 document control, DC-REDLINE-01 red lines.',
  },
  boundary_note: 'Legal cards are plain-English summaries for investigation planning only. They are not legal advice and do not determine liability. If a legal question is not covered, the system must flag the gap for Legal/Compliance rather than guess.',
  slots: {
    law: lawCards,
    accounting: accountingCards,
    auditing: auditingCards,
    policy: policyCards,
  },
  citation_ids: citationIds,
};

const planTasks = [
  {
    id: 'T-01', phase: 'PHASE 0 · PRESERVE', title: 'Preserve evidence and freeze scope',
    timeframe: '0–24 hours', owner: 'Internal Audit + Risk & Compliance',
    actions: [
      'Issue a litigation/evidence hold for email, approval logs, bank confirmations, vendor master history and gate-pass records.',
      'Export audit trails and hash them; keep originals unchanged.',
      'Set the review period to 2026-10-01 to 2026-12-20 for HQ and East Harbour subsidiary.',
    ],
    refs: ['ISA 230', 'ISA 500', 'A-05', 'A-06'],
    guardrail: 'Do not confront any individual or contact external parties during preservation.',
  },
  {
    id: 'T-02', phase: 'PHASE 1 · RELATIONSHIPS', title: 'Map related-party and beneficial-ownership links',
    timeframe: '24–72 hours', owner: 'Internal Audit + Legal/Compliance',
    actions: [
      'Reconcile registry filings, beneficial ownership, shared addresses/phones and bank beneficiary records.',
      'Check related-party declarations and board/ shareholder approvals for the vendor links.',
      'Document which links are verified by two independent records and which remain leads.',
    ],
    refs: ['ISA 550', 'IAS 24', 'LAW-CL-182', 'LAW-CL-22', 'DC-VENDOR-01'],
    guardrail: 'Family/control links are investigation leads, not a finding of wrongdoing.',
  },
  {
    id: 'T-03', phase: 'PHASE 1 · PROCUREMENT', title: 'Review vendor onboarding and split-approval bypass',
    timeframe: '24–72 hours', owner: 'Internal Audit + Procurement review',
    actions: [
      'Reconstruct the vendor creation timeline for Blackthorn, Harbour Bridge Advisory and Clearwater.',
      'Compare bids, emergency override logs, approval timestamps and split invoices against DC-APPR-01.',
      'Confirm whether any commitment crossed the CNY 200,000 CEO approval threshold when aggregated.',
    ],
    refs: ['DC-APPR-01', 'DC-VENDOR-01', 'DC-REDLINE-01', 'A-01', 'A-02'],
    guardrail: 'Do not allow business units to delete or recreate vendor records.',
  },
  {
    id: 'T-04', phase: 'PHASE 2 · MONEY FLOW', title: 'Trace bank flows and obtain independent confirmations',
    timeframe: '48–96 hours', owner: 'Risk & Compliance + Internal Audit',
    actions: [
      'Trace onward transfers from Blackthorn, Harbour Bridge and Clearwater using bank statements and confirmations.',
      'Confirm signatories, beneficiary changes and settlement account ownership with the banks.',
      'Escalate to the bank relationship team for its own AML assessment; any statutory filing remains the bank\u2019s responsibility.',
    ],
    refs: ['ISA 500', 'ISA 505', 'LAW-AML-35', 'A-03', 'A-04'],
    guardrail: 'The company cannot freeze accounts or file on behalf of a financial institution; coordinate through Legal.',
  },
  {
    id: 'T-05', phase: 'PHASE 2 · ACCOUNTING', title: 'Test journal entries and management override',
    timeframe: '48–120 hours', owner: 'Internal Audit + Finance systems',
    actions: [
      'Test manual journals, after-hours postings, accrual reversals and acceptance records.',
      'Compare goods-received evidence with payment releases and check impairment indicators on prepayments.',
      'Identify segregation-of-duties conflicts across approval, treasury, recording and custody.',
    ],
    refs: ['ISA 240', 'IAS 36', 'LAW-AL-5', 'LAW-AL-9', 'LAW-AL-25', 'DC-DOC-01'],
    guardrail: 'Analysis supports inquiry; it does not replace a legal or forensic conclusion.',
  },
  {
    id: 'T-06', phase: 'PHASE 3 · INTERVIEWS', title: 'Plan interviews and independent oversight',
    timeframe: '96–168 hours', owner: 'Audit Committee + Legal/HR',
    actions: [
      'Prepare neutral, fact-based interview outlines for control owners and the implicated leaders.',
      'Agree interview sequencing, representation rights and confidentiality terms with Legal.',
      'Schedule independent Audit Committee oversight sessions.',
    ],
    refs: ['LAW-CL-180', 'LAW-CL-181', 'LAW-NAS-61', 'A-06'],
    guardrail: 'The AI does not conduct interviews, accuse individuals or decide employment consequences.',
  },
  {
    id: 'T-07', phase: 'PHASE 4 · REPORT', title: 'Draft investigation report and remediation plan',
    timeframe: '7–14 days', owner: 'Internal Audit + Governance',
    actions: [
      'Issue a factual report separating verified facts, unresolved leads and recommendations.',
      'Remediate vendor master, related-party declaration, payment threshold and acceptance controls.',
      'Set follow-up testing dates and report to the Audit Committee.',
    ],
    refs: ['ISA 240', 'ISA 230', 'DC-REDLINE-01', 'DC-VENDOR-01'],
    guardrail: 'Human approvers own the findings, conclusions and disciplinary decisions.',
  },
];

const investigationPlan = {
  plan_id: 'PLAN-FR-2026-1204-V1',
  title: 'Draft investigation plan — Executive fraud ring inquiry',
  status: 'DRAFT — PENDING HUMAN APPROVAL',
  prepared_by: 'Risk & Internal Audit Desk (scripted mock)',
  objectives: [
    'Preserve and assess evidence on the eight flagged outbound wires and suspected kickback links.',
    'Determine whether related-party disclosure, approval matrix and document controls were bypassed.',
    'Assess control deficiencies and recommend remediation without making a legal finding.',
    'Support an independent, human-led inquiry governed by the Audit Committee.',
  ],
  scope: {
    period: '2026-10-01 to 2026-12-20',
    entities: ['Helix Harbour Industrial Group Ltd (synthetic HQ)', 'East Harbour Subsidiary', 'Blackthorn Trading Ltd', 'Harbour Bridge Advisory', 'Clearwater Logistics Ltd'],
    accounts: 'Synthetic bank accounts ending 0417, 7721 and 8803; no real bank account data.',
    limits: 'Synthetic data only; no statutory audit opinion, legal advice or disciplinary determination.',
  },
  tasks: planTasks,
  evidence_requests: [
    'Complete vendor master change log and vendor onboarding files for all three external counterparties.',
    'Bank statements, wire confirmations, beneficiary change logs and signatory records (synthetic).',
    'Approval matrices, emergency override logs and after-hours approval timestamps.',
    'Goods reception records, gate passes, delivery notes and acceptance sign-offs.',
    'Journal entry listings and accrual/reversal detail for advisory fees and equipment prepayments.',
    'Related-party declarations, conflict-of-interest disclosures and board/committee minutes.',
    'Org charts, delegated authority matrix and segregation-of-duties matrix.',
    'Registry search results, beneficial-ownership records and shared address/phone evidence.',
  ],
  interviews: [
    { id: 'I-01', audience: 'Treasury Manager and payment operators', focus: 'Split wires, payee changes and approval hand-offs.', stage: 'Phase 3' },
    { id: 'I-02', audience: 'Procurement and Commercial control owners', focus: 'Vendor onboarding, bid waiver and single-source evaluation.', stage: 'Phase 3' },
    { id: 'I-03', audience: 'Subsidiary GM and site operations', focus: 'Goods acceptance without delivery and shared registered address.', stage: 'Phase 3' },
    { id: 'I-04', audience: 'CFO and Project Director', focus: 'Manual override, related-party disclosure and change orders — with Legal present.', stage: 'Phase 3' },
  ],
  prohibited_actions: [
    'Do not conclude guilt, liability or disciplinary outcomes.',
    'Do not contact external parties or banks except through the authorised human team.',
    'Do not freeze accounts, search personal devices or make regulatory filings.',
    'Do not publish names pending human approval and due process.',
  ],
  citation_ids: citationIds,
};

const humanGate = {
  required: true,
  status: 'PENDING',
  submitted_by: 'AI planner (scripted mock) — DRAFT ONLY',
  approver_roles: ['Chief Audit Executive', 'Audit Committee Chair'],
  question: 'Approve this draft investigation plan and evidence-preservation scope?',
  options: [
    { id: 'APPROVE_PLAN', label: 'Approve plan', note: 'Authorises Phase 0–1 work only; further human gates apply before interviews.' },
    { id: 'REQUEST_MORE_EVIDENCE', label: 'Request more evidence', note: 'Keeps the gate pending and records missing evidence.' },
    { id: 'ESCALATE_TO_AUDIT_COMMITTEE', label: 'Escalate to Audit Committee', note: 'Marks the file for independent committee oversight.' },
  ],
  decision: null,
  decided_at: null,
  decided_by: null,
  local_demo_note: 'Interactive buttons on the case page are a local, non-persistent demonstration. No real approval occurs.',
};

/* ---------- Assemble document ---------- */
const summary = {
  case_id: 'FR-2026-1204',
  case_name: 'Red Ledger — Executive Fraud Ring',
  entity: 'Helix Harbour Industrial Group Ltd',
  synthetic: true,
  posture: 'SUSPECTED — INVESTIGATION PLANNING ONLY',
  status: 'AWAITING HUMAN APPROVAL',
  risk_rating: 'HIGH',
  implicated_internal_leaders: internalLeaders.length,
  implicated_external_parties: externalNodes.length,
  external_entities: externalNodes.filter((n) => n.category === 'external_entity').length,
  external_people: externalNodes.filter((n) => n.category === 'external_person').length,
  flagged_wires: transactions.length,
  alerts: alerts.length,
  outbound_wires_total_cny: outboundTotal,
  suspected_kickbacks_cny: kickbackTotal,
  total_exposure_cny: outboundTotal + kickbackTotal,
  evidence_items: 8,
  plan_workstreams: planTasks.length,
  citations: citationIds.length,
  human_gate_status: 'PENDING',
};

const doc = {
  schema_version: 'fraud_ring_case_v1',
  mode: 'SCRIPTED MOCK',
  synthetic_notice: 'All persons, companies, accounts, dates, amounts and documents in this file are synthetic and generated by a deterministic script. No real person, company or transaction is identified. Any resemblance to actual persons or entities is coincidental. This is not a legal finding, audit opinion or regulatory report.',
  generated_by: 'scripts/build_fraud_ring_case.js',
  seed: SEED,
  selection_rule: 'Internal leaders: CFO is a fixed anchor; remaining leaders = 3–5 selected by a seeded Fisher-Yates shuffle from 8 synthetic leadership roles; total = 4–6. Amounts and split wire amount are seeded. Rerunning the script reproduces the same file hash.',
  reproducibility: {
    seed: SEED,
    rerun: 'node scripts/build_fraud_ring_case.js',
    content_hash_scope: 'Entire document excluding this content_hash field (canonical JSON, 2-space indent).',
  },
  summary,
  entity_profile: {
    id: 'ENT-00', name: 'Helix Harbour Industrial Group Ltd', short_name: 'Helix Harbour',
    industry: 'Synthetic industrial equipment and warehouse operations', jurisdiction: 'Synthetic jurisdiction',
    reporting_currency: 'CNY', synthetic: true,
  },
  red_lines_triggered: [
    'DC-REDLINE-01 · approval override and threshold splitting',
    'DC-REDLINE-01 · undisclosed conflict / related-party dealing',
    'DC-REDLINE-01 · false or missing transaction records',
  ],
  internal_leaders: internalLeaders,
  external_parties: externalNodes,
  nodes,
  edges,
  transactions,
  alerts,
  verification: {
    seeded_selection_check: `leaderCount=${leaderCount}; internal=${internalLeaders.map((l) => `${l.id}:${l.short_title}`).join(' | ')}`,
    totals_check: {
      outbound: transactions.reduce((s, t) => s + t.amount_cny, 0),
      kickbacks: kickbackTotal,
      combined: outboundTotal + kickbackTotal,
      split_wire_each: splitAmount,
      split_wires_total: splitAmount * 3,
      below_ceo_threshold: splitAmount < 200000,
      above_cfo_threshold: splitAmount > 50000,
    },
  },
  workflow,
  rag,
  investigation_plan: investigationPlan,
  human_gate: humanGate,
};

const canonical = JSON.stringify(doc, null, 2);
const hash = `sha256:${createHash('sha256').update(canonical).digest('hex')}`;
doc.content_hash = hash;

const jsonText = `${JSON.stringify(doc, null, 2)}\n`;
const jsText = `// Auto-generated by scripts/build_fraud_ring_case.js — deterministic synthetic sample.\n// Do not hand-edit; rerun the script instead.\nwindow.__FRAUD_CASE__ = ${JSON.stringify(doc)};\n`;
writeFileSync(join(outDir, 'fraud_ring_case.json'), jsonText);
writeFileSync(join(outDir, 'fraud_ring_case.js'), jsText);

console.log(JSON.stringify({
  ok: true,
  seed: SEED,
  output: ['fraud-case/sample/fraud_ring_case.json', 'fraud-case/sample/fraud_ring_case.js'],
  content_hash: hash,
  summary,
  internal_leaders: internalLeaders.map((l) => `${l.id} ${l.name} (${l.short_title})`),
  nodes: nodes.length,
  edges: edges.length,
  split_wire_each: splitAmount,
  verification: doc.verification.totals_check,
}, null, 2));