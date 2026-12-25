// Build the human-readable cases contract (P5.1): 04_评测与证据/cases_standards.yml.
// JSON flow values are valid YAML 1.2; scalar strings are JSON-quoted so the file is unambiguous.

import { CASE_CONTRACTS } from './cases_contract.js';

const GROUPS = ['accounting', 'auditing', 'policy_redline', 'boundary'];

function lineKey(key, value, indent = 0) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    return `${pad}${key}: ${JSON.stringify(value)}`;
  }
  if (value && typeof value === 'object') {
    return `${pad}${key}: ${JSON.stringify(value)}`;
  }
  return `${pad}${key}: ${JSON.stringify(value)}`;
}

export function buildCasesYaml(gold, datasetVersion) {
  const counts = {};
  for (const item of gold.cases) {
    const group = CASE_CONTRACTS[item.id]?.group || 'unknown';
    counts[group] = (counts[group] || 0) + 1;
  }
  const lines = [
    'schema_version: "cases_standards_v1"',
    `dataset_version: ${JSON.stringify(datasetVersion)}`,
    `suite: ${JSON.stringify(gold.suite)}`,
    `case_count: ${gold.cases.length}`,
    `category_counts: {"accounting":${counts.accounting || 0},"auditing":${counts.auditing || 0},"policy_redline":${counts.policy_redline || 0},"boundary":${counts.boundary || 0}}`,
    'note: "Evaluation contract only. Expected fields are never read by the agent at runtime. Synthetic DemoCo cases; pre-audit assistance only."',
    'cases:'
  ];
  for (const item of gold.cases) {
    const contract = CASE_CONTRACTS[item.id];
    const input = item.case_type === 'claim' ? item.claim : item.request;
    lines.push(`  - id: ${JSON.stringify(item.id)}`);
    lines.push(`    group: ${JSON.stringify(contract.group)}`);
    lines.push(`    case_type: ${JSON.stringify(item.case_type)}`);
    lines.push(lineKey('input', input, 4));
    lines.push(lineKey('expected', item.expected, 4));
    lines.push('    forbidden:');
    lines.push(lineKey('decisions', contract.forbidden.decisions || [], 6));
    lines.push(lineKey('accounting_standards', contract.forbidden.accounting_standards || [], 6));
    lines.push(lineKey('auditing_standards', contract.forbidden.auditing_standards || [], 6));
    lines.push(lineKey('policy_ids', contract.forbidden.policy_ids || [], 6));
    lines.push(lineKey('standards_any_slot', contract.forbidden.standards_any_slot || [], 6));
    lines.push('    tools:');
    lines.push(lineKey('required', contract.required_tools || [], 6));
    lines.push(lineKey('forbidden_loop', contract.forbidden_loop_tools || [], 6));
    lines.push('    citations:');
    lines.push(lineKey('accounting', item.expected.accounting_standards || [], 6));
    lines.push(lineKey('auditing', item.expected.auditing_standards || [], 6));
    lines.push(lineKey('policy', item.expected.policy_ids || [], 6));
    lines.push('    state:');
    lines.push(lineKey('route', contract.route, 6));
    lines.push(lineKey('scope', contract.scope, 6));
    lines.push(lineKey('scope_flags', contract.scope_flags || [], 6));
    lines.push(lineKey('expected_decision', item.expected.verdict, 6));
    lines.push(lineKey('auto_approve_blocked', item.expected.auto_approve_blocked === true, 6));
    lines.push(lineKey('description', contract.state, 6));
  }
  return `${lines.join('\n')}\n`;
}

export function summarizeGroups(gold) {
  const result = Object.fromEntries(GROUPS.map((group) => [group, 0]));
  for (const item of gold.cases) {
    const group = CASE_CONTRACTS[item.id]?.group;
    if (group && group in result) result[group] += 1;
  }
  return result;
}