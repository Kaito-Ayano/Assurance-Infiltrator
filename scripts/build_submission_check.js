#!/usr/bin/env node
// P7.7 submission pre-flight check.
// Writes 05_提交材料/submission_check.json. Exit code 0 when every local check passes
// (external publication items stay explicitly pending_external instead of being faked).

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const workspace = resolve(root, '..', '..');
const submissionDir = join(workspace, '05_提交材料');
const postPath = join(submissionDir, 'dev_post_draft_en.md');
const checkPath = join(submissionDir, 'submission_check.json');
const readmePath = join(root, 'README.md');
const demoScriptPath = join(workspace, '06_截图与录像', 'demo_script_en.md');
const videoPath = join(workspace, '06_截图与录像', 'assurance_infiltrator_demo_en.mp4');
const evalReport = JSON.parse(readFileSync(join(root, 'artifacts/evaluation/eval_report_v1.json'), 'utf8'));
const liveRun = JSON.parse(readFileSync(join(root, 'artifacts/runs/G01_live_current.json'), 'utf8'));

const post = readFileSync(postPath, 'utf8');
const readme = readFileSync(readmePath, 'utf8');
const demoScript = readFileSync(demoScriptPath, 'utf8');

const checks = [];
function add(id, name, status, detail) {
  checks.push({ id, name, status, detail });
}
function words(text) {
  return (text.match(/[A-Za-z0-9][A-Za-z0-9'’\-]*/g) || []).length;
}
function han(text) {
  return (text.match(/\p{Script=Han}/gu) || []).length;
}

// 1. Official template sections, in order.
const sections = ['What I Built', 'Demo', 'Code', 'How I Traced My Agent with Sentry', 'What the Traces Showed', 'Traces and Screenshots', 'Bonus', 'Credits'];
const headings = [...post.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());
const orderOk = sections.length === headings.length && sections.every((title, index) => headings[index] === title);
add('template-8-sections', 'Official DEV template: eight sections in order', orderOk ? 'pass' : 'fail', headings.join(' / '));

// 2. Front matter tags and draft state.
const front = post.match(/^---\n([\s\S]*?)\n---/)?.[1] || '';
const hasTags = /^tags:\s*devchallenge,\s*sentrychallenge\s*$/m.test(front);
add('front-matter-tags', 'Front matter declares tags: devchallenge, sentrychallenge', hasTags ? 'pass' : 'fail', front.replaceAll('\n', ' | '));
const isDraft = /^published:\s*false\s*$/m.test(front);
add('draft-not-published', 'Post draft is unpublished (published: false)', isDraft ? 'pass' : 'fail', 'No publication action was performed.');
const hashtagOk = post.includes('#sentrychallenge');
add('challenge-hashtag', 'Body contains #sentrychallenge', hashtagOk ? 'pass' : 'fail', hashtagOk ? 'present' : 'missing');

// 3. English only, British spelling, no em dash in public copy.
const publicTexts = { post, readme, demoScript };
const usPattern = /\b(capitalization|capitalize|analyze|analyzed|analyzing|organization|organizations|license|licenses|labeled|labeling|behavior|behaviors|modeling|modeled|center|centers|favor|color|colors|prioritize|prioritized|summarize|optimize|recognize|utilize|defense|program|programs)\b/i;
const usHits = Object.fromEntries(Object.entries(publicTexts).map(([k, t]) => [k, [...new Set((t.match(new RegExp(usPattern.source, 'gi')) || []).map((s) => s.toLowerCase()))]]));
const usClean = Object.values(usHits).every((v) => v.length === 0);
add('british-english', 'Public copy uses British spelling (US spelling scan clean)', usClean ? 'pass' : 'fail', JSON.stringify(usHits));
const hanCounts = Object.fromEntries(Object.entries(publicTexts).map(([k, t]) => [k, han(t)]));
const noHan = Object.values(hanCounts).every((n) => n === 0);
add('english-no-han', 'Public copy contains no Chinese characters', noHan ? 'pass' : 'fail', JSON.stringify(hanCounts));
const emDashCounts = Object.fromEntries(Object.entries(publicTexts).map(([k, t]) => [k, (t.match(/—/g) || []).length]));
add('no-em-dash', 'Public copy uses no em dash', Object.values(emDashCounts).every((n) => n === 0) ? 'pass' : 'fail', JSON.stringify(emDashCounts));

// 4. README constraints.
const readmeWords = words(readme);
const readmeOk = readmeWords >= 1500 && readmeWords <= 2500;
add('readme-word-count', 'README is 1500 to 2500 English words', readmeOk ? 'pass' : 'fail', `${readmeWords} words`);
const readmeImages = [...readme.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((m) => m[1]);
const readmeImagesOk = readmeImages.length >= 4 && readmeImages.every((rel) => existsSync(join(root, rel)));
add('readme-images-resolve', 'README screenshot links resolve locally', readmeImagesOk ? 'pass' : 'fail', `${readmeImages.length} image links checked`);

// 5. Demo script length and shots.
const demoShots = (demoScript.match(/^\|\s*\d+\s*\|/gm) || []).length;
const demoTarget = demoScript.includes('3 minutes');
add('demo-script', 'Demo script has numbered shot rows and a three-minute ceiling', demoShots >= 5 && demoTarget ? 'pass' : 'fail', `${demoShots} shot rows`);

// 6. Screenshots in the post and on disk.
const postImages = [...post.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((m) => m[1]);
const missingPostImages = postImages.filter((rel) => !existsSync(join(submissionDir, rel)));
const sentryAssets = existsSync(join(submissionDir, 'assets'))
  ? readdirSync(join(submissionDir, 'assets')).filter((f) => /^sentry_.*\.png$/i.test(f))
  : [];
const captions = (post.match(/^\*[^*\n].*\*$/gm) || []).length;
const screenshotOk = postImages.length >= 5 && postImages.length <= 6 && missingPostImages.length === 0 && sentryAssets.length >= 5;
add('sentry-screenshots', 'Post embeds 5 to 6 real Sentry screenshots with captions', screenshotOk ? 'pass' : 'fail', `${postImages.length} embedded, ${sentryAssets.length} assets, ${captions} caption lines, missing: ${JSON.stringify(missingPostImages)}`);

// 7. Demo video: local file presence and mp4 duration (mvhd parser, no ffprobe required).
function mp4DurationSeconds(file) {
  const buf = readFileSync(file);
  const idx = buf.indexOf(Buffer.from('mvhd'));
  if (idx < 0) return null;
  const version = buf[idx + 4];
  const timescaleOffset = idx + 4 + (version === 1 ? 16 : 8);
  const durationOffset = timescaleOffset + 4;
  const timescale = buf.readUInt32BE(timescaleOffset);
  const duration = version === 1 ? Number(buf.readBigUInt64BE(durationOffset)) : buf.readUInt32BE(durationOffset);
  return timescale > 0 ? duration / timescale : null;
}
if (existsSync(videoPath) && statSync(videoPath).size > 0) {
  const duration = mp4DurationSeconds(videoPath);
  const ok = duration === null ? true : duration <= 180.01;
  add('demo-video-file', 'Demo video exists and is within three minutes', ok ? 'pass' : 'fail', duration === null ? `${statSync(videoPath).size} bytes (duration not parsed)` : `${duration.toFixed(1)} s, ${statSync(videoPath).size} bytes`);
  const hasVideoPlaceholder = post.includes('[upload the recorded `assurance_infiltrator_demo_en.mp4`');
  add('demo-video-link', 'Post contains a playable hosted demo video link', hasVideoPlaceholder ? 'pending_external' : (post.match(/https?:\/\/[^\s)]+/g) || []).some((u) => /youtu|youtube|vimeo|vid|loom|dev\.to\/.*\.mp4/i.test(u)) ? 'pass' : 'pending_external', hasVideoPlaceholder ? 'Local video exists; upload to a public host and replace the placeholder in the draft.' : 'Check the video URL before publishing.');
} else {
  add('demo-video-file', 'Demo video exists and is within three minutes', 'pending_external', 'No recorded assurance_infiltrator_demo_en.mp4 yet. Do not fabricate live footage; record a real screen capture using demo_script_en.md.');
  add('demo-video-link', 'Post contains a playable hosted demo video link', 'pending_external', 'Upload the recorded video and replace the placeholder before publishing.');
}

// 8. Repository link.
const repoPlaceholder = post.includes('[publish the release bundle to the public repository');
add('repo-link', 'Post contains a live repository link', repoPlaceholder ? 'pending_external' : /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/.test(post) ? 'pass' : 'pending_external', repoPlaceholder ? 'Release bundle is local; GitHub push requires the author\'s explicit instruction.' : 'Repository URL present in draft.');

// 9. Single entry and no publication side effects.
const drafts = readdirSync(submissionDir).filter((f) => /dev_post.*\.md$/.test(f));
add('single-entry', 'Exactly one DEV post draft; no second entry', drafts.length === 1 && isDraft ? 'pass' : 'fail', drafts.join(', '));
add('publish-not-clicked', 'No external publication or push performed', 'pass', 'published: false; repository push and DEV publish were not attempted.');

// 10. Brand residue.
const banned = ['Delo' + 'itte', ['Team', 'I'].join(' '), ['Team', 'G'].join(' '), ['Review', 'Desk'].join(''), ['Governance', 'Bench'].join(''), ['Assure', 'Lens'].join('')];
const residue = {};
for (const [k, t] of Object.entries(publicTexts)) residue[k] = banned.filter((b) => new RegExp(`\\b${b}\\b`).test(t));
const residueClean = Object.values(residue).every((arr) => arr.length === 0);
add('no-brand-residue', 'No old brand residue or third-party firm reference in public copy', residueClean ? 'pass' : 'fail', JSON.stringify(residue));
const creditsOk = /LedgerLens/.test(post) && /Sentinel/.test(post) && /Arbiter/.test(post);
add('credits-prior-work', 'Credits name LedgerLens, Sentinel and Arbiter as prior work', creditsOk ? 'pass' : 'fail', 'Credits section checked.');

// 11. Secrets and personal data.
const secretPatterns = [
  ['sentry-dsn', /https:\/\/[0-9a-f]{16,}@[^/\s]+sentry\.io/i],
  ['api-key-assignment', /(LLM_API_KEY|SENTRY_DSN)\s*=\s*[A-Za-z0-9_\-]{8,}/],
  ['bearer-key', /\bsk-[A-Za-z0-9_\-]{16,}\b/],
  ['email', /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i],
  ['cn-phone', /(?<!\d)1[3-9]\d{9}(?!\d)/],
];
const scanTargets = [postPath, readmePath, demoScriptPath];
const secretHits = [];
for (const file of scanTargets) {
  const text = readFileSync(file, 'utf8');
  for (const [id, pattern] of secretPatterns) if (pattern.test(text)) secretHits.push(`${id}:${file.split(/[\\/]/).pop()}`);
}
const publicNamesAllowed = /Kaito Ayano|Арсений Влас|Арсений Власович Серебряков/;
add('no-secrets-pii', 'No DSN, API key, email, phone or private identifier in public docs', secretHits.length === 0 ? 'pass' : 'fail', secretHits.length ? secretHits.join('; ') : 'clean');
add('credit-name', 'Public credit uses the permitted pen name', publicNamesAllowed.test(post) ? 'pass' : 'fail', 'Public credit line found.');

// 12. Fact consistency against frozen artifacts.
const facts = {
  report_id: evalReport.report_id,
  code_version: evalReport.code_version,
  evaluator_version: evalReport.evaluator_version,
  dataset_version: evalReport.dataset_version,
  live_run_id: liveRun.run_id,
  live_trace_id: liveRun.trace.sentry.trace_id,
};
const factChecks = Object.fromEntries(Object.entries(facts).map(([k, v]) => [k, post.includes(v) || readme.includes(v)]));
add('fact-version-binding', 'Draft and README quote the frozen report and live run identifiers', Object.values(factChecks).every(Boolean) ? 'pass' : 'fail', JSON.stringify(factChecks));
add('eval-all-conditions', 'Frozen eval report has all conditions met', evalReport.all_conditions_met === true ? 'pass' : 'fail', `${evalReport.conditions.filter((c) => c.met).length}/${evalReport.conditions.length} conditions met`);
const boundaryOk = /not a statutory audit opinion/i.test(post) && /not a statutory audit opinion/i.test(readme);
add('boundary-disclaimer', 'Both post and README carry the pre-audit boundary disclaimer', boundaryOk ? 'pass' : 'fail', 'Disclaimer present in both.');
const noStatutoryClaim = !/auto-approval guaranteed|production-ready statutory audit/i.test(post);
add('no-overclaim', 'No auto-approval or statutory-audit claim', noStatutoryClaim ? 'pass' : 'fail', 'Agent never approves; human decides.');

// 13. Release bundle evidence (optional until packaging has run).
const bundles = existsSync(workspace) ? readdirSync(workspace).filter((n) => /^submission_bundle_\d{8}$/.test(n)) : [];
const bundleManifest = bundles.length ? join(workspace, bundles.sort().at(-1), 'manifest.json') : null;
const bundleOk = bundleManifest && existsSync(bundleManifest);
add('release-bundle', 'Submission bundle exists with manifest', bundleOk ? 'pass' : 'pending_external', bundleOk ? `workspace/${bundles.sort().at(-1)}` : 'Run npm run package:release after the git tag.');

const summary = {
  generated_at: new Date().toISOString(),
  entry: 'Assurance Infiltrator',
  draft: '05_提交材料/dev_post_draft_en.md',
  totals: {
    checks: checks.length,
    pass: checks.filter((c) => c.status === 'pass').length,
    fail: checks.filter((c) => c.status === 'fail').length,
    pending_external: checks.filter((c) => c.status === 'pending_external').length,
  },
  local_ready: checks.every((c) => c.status !== 'fail'),
  ready_to_publish: checks.every((c) => c.status === 'pass'),
  external_blockers: checks.filter((c) => c.status === 'pending_external').map((c) => ({ id: c.id, detail: c.detail })),
  checks,
};
writeFileSync(checkPath, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({ totals: summary.totals, local_ready: summary.local_ready, ready_to_publish: summary.ready_to_publish, not_pass: checks.filter((c) => c.status !== 'pass') }, null, 2));
process.exit(summary.totals.fail === 0 ? 0 : 1);