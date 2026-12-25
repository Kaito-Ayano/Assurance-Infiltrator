// Version binding for evaluation evidence (MyBuddy 13: results must match a code version).
// Deterministic content hashes: no git repository is required at this stage.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

function listFiles(root, relativeDir, filter = () => true) {
  const directory = join(root, relativeDir);
  const entries = [];
  for (const name of readdirSync(directory).sort()) {
    const full = join(directory, name);
    const info = statSync(full);
    if (info.isDirectory()) {
      entries.push(...listFiles(root, join(relativeDir, name), filter));
    } else if (filter(full)) {
      entries.push(full);
    }
  }
  return entries;
}

function hashFiles(root, files) {
  const hash = createHash('sha256');
  const manifest = [];
  for (const file of [...new Set(files)].sort()) {
    const relativePath = relative(root, file).replace(/\\/g, '/');
    const digest = sha256(readFileSync(file));
    manifest.push({ path: relativePath, sha256: digest });
    hash.update(relativePath);
    hash.update('\0');
    hash.update(digest);
    hash.update('\n');
  }
  return { digest: hash.digest('hex').slice(0, 12), manifest };
}

export function computeVersions(root) {
  const agentFiles = [
    join(root, 'package.json'),
    ...listFiles(root, 'src', (file) => file.endsWith('.js')),
    join(root, 'data', 'gold_cases.json'),
    join(root, 'data', 'policies.json'),
    join(root, 'data', 'standards.json')
  ];
  const evaluatorFiles = [
    ...listFiles(root, 'eval', (file) => file.endsWith('.js')),
    join(root, 'scripts', 'run_pass3_live.js'),
    join(root, 'scripts', 'build_eval_report.js')
  ];
  const datasetFiles = [
    join(root, 'data', 'gold_cases.json'),
    join(root, 'data', 'legacy_claims_60.json'),
    join(root, 'data', 'legacy_policy_expense.json'),
    join(root, 'eval', 'cases_contract.js')
  ];
  const agent = hashFiles(root, agentFiles);
  const evaluator = hashFiles(root, evaluatorFiles);
  const dataset = hashFiles(root, datasetFiles);
  return {
    agent_version: 'assurance-infiltrator@0.2.0',
    code_version: `assurance-infiltrator@0.2.0+src.${agent.digest}`,
    agent_hash: agent.digest,
    evaluator_version: `eval-v1+${evaluator.digest}`,
    evaluator_hash: evaluator.digest,
    dataset_version: `eval-datasets-v1+${dataset.digest}`,
    dataset_hash: dataset.digest,
    manifest: {
      agent_files: agent.manifest.length,
      evaluator_files: evaluator.manifest.length,
      dataset_files: dataset.manifest.length
    }
  };
}