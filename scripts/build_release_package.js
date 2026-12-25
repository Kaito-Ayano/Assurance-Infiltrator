#!/usr/bin/env node
// Assemble the submission bundle from the frozen repository and workspace records.
// Usage: npm run package:release [-- --out <dir>]
// Output: <workspace>/submission_bundle_<YYYYMMDD>/ and submission_bundle_<YYYYMMDD>.zip
// Never includes .env, node_modules, .git, artifacts/tmp, logs or browser profiles.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const workspace = resolve(root, '..', '..');

function arg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
}
function stamp() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Qyzylorda', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  return `${parts.year}${parts.month}${parts.day}`;
}
function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}
function git(args, cwd = root) {
  try {
    return execFileSync('C:/Program Files/Git/cmd/git.exe', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}
function copyTree(src, dst, filter = () => true) {
  if (!existsSync(src)) return;
  cpSync(src, dst, {
    recursive: true,
    filter: (path) => {
      const rel = relative(workspace, path).replaceAll('\\', '/');
      if (!filter(rel, path)) return false;
      return true;
    },
  });
}
function walk(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, base, out);
    else out.push({ path: relative(base, full).replaceAll('\\', '/'), bytes: st.size });
  }
  return out;
}

const date = stamp();
const outName = arg('--out') || `submission_bundle_${date}`;
const outDir = resolve(workspace, outName);
if (!outDir.startsWith(workspace + '\\')) throw new Error('Refusing to write outside the workspace.');
rootGuard(outDir);
function rootGuard(dir) {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

const repoDst = join(outDir, 'repo');
const wsDst = join(outDir, 'workspace');

const forbiddenSegments = new Set(['node_modules', '.git', '.chrome-temp', 'tmp', 'profile']);
function repoFilter(rel) {
  if (!rel) return true;
  const segs = rel.split('/');
  if (segs.some((s) => forbiddenSegments.has(s))) return false;
  if (segs.includes('artifacts') && segs.includes('tmp')) return false;
  const leaf = segs[segs.length - 1];
  if (leaf === '.env' || (leaf.startsWith('.env.') && leaf !== '.env.example')) return false;
  if (leaf.endsWith('.log')) return false;
  return true;
}

mkdirSync(outDir, { recursive: true });
copyTree(root, repoDst, (rel) => repoFilter(rel.replace(/^repo\//, '')));

const workspaceDirs = ['00_计划与合规', '04_评测与证据', '05_提交材料', '06_截图与录像', '07_验收记录'];
mkdirSync(wsDst, { recursive: true });
for (const name of workspaceDirs) {
  const src = join(workspace, name);
  if (existsSync(src)) cpSync(src, join(wsDst, name), { recursive: true });
}
if (existsSync(join(workspace, 'README.md'))) cpSync(join(workspace, 'README.md'), join(wsDst, 'README.md'));

const evalReport = JSON.parse(readFileSync(join(root, 'artifacts/evaluation/eval_report_v1.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const head = git(['rev-parse', 'HEAD']);
const tag = git(['describe', '--tags', '--exact-match', 'HEAD']);
const status = git(['status', '--porcelain']);
const repoFiles = walk(repoDst);
const wsFiles = walk(wsDst);
const keyFiles = [
  'README.md',
  'package.json',
  'artifacts/evaluation/eval_report_v1.json',
  'artifacts/runs/G01_live_current.json',
  'artifacts/governance/G01_governance_diagnostic_v1.json',
  'artifacts/evaluation/pass3_attempts_v1.json',
  'artifacts/evaluation/pass3_attempts_batch4_g06_offplan_policy_failure.json',
  'artifacts/traces/trace_before_standards_mix.json',
  'artifacts/traces/trace_after_clean.json',
].map((rel) => {
  const full = join(root, rel);
  return existsSync(full) ? { path: rel, bytes: statSync(full).size, sha256: sha256(full) } : { path: rel, missing: true };
});

const manifest = {
  schema: 'submission_bundle_v1',
  generated_at: new Date().toISOString(),
  entry: 'Assurance Infiltrator',
  public_credit: 'Kaito Ayano (Арсений Влас)',
  bundle: outName,
  git: { head, tag, clean: status === '', status_checked_via: 'git status --porcelain' },
  version: {
    code_version: evalReport.code_version,
    evaluator_version: evalReport.evaluator_version,
    dataset_version: evalReport.dataset_version,
    report_id: evalReport.report_id,
    all_conditions_met: evalReport.all_conditions_met,
  },
  package: { name: pkg.name, version: pkg.version },
  contents: {
    repo_files: repoFiles.length,
    repo_bytes: repoFiles.reduce((n, f) => n + f.bytes, 0),
    workspace_files: wsFiles.length,
    workspace_bytes: wsFiles.reduce((n, f) => n + f.bytes, 0),
  },
  key_files: keyFiles,
  excluded: ['.env', '.env.* except .env.example', 'node_modules/', '.git/', 'artifacts/tmp/', '*.log', '.chrome-temp/', 'browser profiles'],
  notes: [
    'Synthetic DemoCo data only. Pre-audit assistance, not a statutory audit opinion.',
    'Sentry screenshots in the submission include before/after real-page captures plus the frozen final trace 2f92adc8e4d842929cccfa292547a3e8 and its 24h Agents overview; see captions for trace IDs.',
    'DEV publication, GitHub push and the demo video upload are external actions that require the author\'s explicit instruction.',
  ],
};
const manifestPath = join(outDir, 'manifest.json');
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(join(outDir, 'README_SUBMISSION.md'), `# ${outName}\n\n- Entry: Assurance Infiltrator\n- Code version: ${manifest.version.code_version}\n- Evaluator version: ${manifest.version.evaluator_version}\n- Dataset version: ${manifest.version.dataset_version}\n- Eval report: ${manifest.version.report_id} (all conditions met: ${manifest.version.all_conditions_met})\n- Git tag: ${tag || 'not tagged'}\n- Git HEAD: ${head || 'not a git repository'}\n- Working tree clean at packaging: ${status === ''}\n\nFolders: \`repo/\` is the frozen application repository; \`workspace/\` holds planning, evaluation evidence, submission drafts, screenshots and acceptance records. Secrets and temporary files are excluded. See \`manifest.json\`.\n`);

// Zip with the Windows tar.exe (bsdtar supports zip through -a).
const zipPath = resolve(workspace, `${outName}.zip`);
if (existsSync(zipPath)) rmSync(zipPath, { force: true });
try {
  execFileSync('tar.exe', ['-a', '-c', '-f', zipPath, '-C', workspace, outName], { stdio: 'ignore' });
  manifest.zip = { path: basename(zipPath), bytes: statSync(zipPath).size };
} catch (error) {
  manifest.zip = { path: null, error: String(error?.message || error) };
}
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({
  bundle: outDir,
  zip: manifest.zip,
  git: manifest.git,
  repo_files: manifest.contents.repo_files,
  workspace_files: manifest.contents.workspace_files,
  version: manifest.version,
}, null, 2));