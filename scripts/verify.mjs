import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const args = process.argv.slice(2);

function getFlag(name, fallback) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const incidentId = getFlag('--incident', 'INC-001');
const attempt = Number(getFlag('--attempt', '1'));
const baseRef = getFlag('--base', 'incident/INC-001-webkit-checkout');

const incidentPath = path.join(ROOT, 'docs', 'incidents', `${incidentId}.json`);
const repairContractPath = path.join(ROOT, 'docs', 'contracts', 'repair-task.json');

if (!fs.existsSync(incidentPath)) {
  console.error(`Incident fixture not found: ${incidentPath}`);
  process.exit(1);
}

const incident = JSON.parse(fs.readFileSync(incidentPath, 'utf8'));
const repairContract = JSON.parse(fs.readFileSync(repairContractPath, 'utf8'));

const targetProject = incident.local_reproduction_project || incident.target_cohort.project;
const controlProject = incident.control_cohort.project;
const regressionProject = 'mobile-chrome';

const verifyDir = path.join(ROOT, 'artifacts', incidentId, 'verification', `attempt-${attempt}`);
const repairDir = path.join(ROOT, 'artifacts', incidentId, 'repair', `attempt-${attempt}`);
const checkpointDir = path.join(ROOT, 'artifacts', 'checkpoints');
fs.mkdirSync(verifyDir, { recursive: true });
fs.mkdirSync(repairDir, { recursive: true });
fs.mkdirSync(checkpointDir, { recursive: true });

function relPath(p) {
  return path.relative(ROOT, path.resolve(ROOT, p)).replace(/\\/g, '/');
}

function runCmd(command, cmdArgs, opts = {}) {
  const start = Date.now();
  const res = spawnSync(command, cmdArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: opts.shell ?? false,
    env: { ...process.env, ...opts.env },
    maxBuffer: 25 * 1024 * 1024,
  });
  return {
    ok: res.status === 0,
    exitCode: res.status ?? -1,
    durationMs: Date.now() - start,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
  };
}

function runNpmScript(scriptName) {
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  return runCmd(npmBin, ['run', scriptName], { shell: process.platform === 'win32' });
}

function runPlaywright(project) {
  const reset = runCmd(process.execPath, [path.join(ROOT, 'scripts', 'reset-e2e.mjs')]);
  if (!reset.ok) {
    return {
      ok: false,
      durationMs: reset.durationMs,
      details: `reset-e2e failed (exit ${reset.exitCode})`,
      reportRef: null,
    };
  }
  const pwCli = path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
  const reportPath = path.join(verifyDir, `${project}.json`);
  const outDir = path.join(verifyDir, `${project}-results`);
  const res = runCmd(
    process.execPath,
    [pwCli, 'test', `--project=${project}`, '--reporter=json', `--output=${outDir}`],
    { env: { PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath } }
  );
  return {
    ok: res.ok,
    durationMs: reset.durationMs + res.durationMs,
    details: res.ok
      ? `Playwright project '${project}' passed.`
      : `Playwright project '${project}' failed (exit ${res.exitCode}).`,
    reportRef: fs.existsSync(reportPath) ? relPath(reportPath) : null,
  };
}

function globToRegex(glob) {
  const escaped = glob
    .replace(/\\/g, '/')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__DOUBLE_STAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/__DOUBLE_STAR__/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function checkDiffGuard() {
  const start = Date.now();
  const diffRes = runCmd('git', ['diff', '--name-only', `${baseRef}..HEAD`]);
  if (!diffRes.ok) {
    return {
      status: 'FAIL',
      duration_ms: Date.now() - start,
      changed_files: [],
      details: `git diff failed against ${baseRef}: ${diffRes.stderr}`,
    };
  }
  const changed = diffRes.stdout
    ? diffRes.stdout.split(/\r?\n/).map((f) => f.trim().replace(/\\/g, '/')).filter(Boolean)
    : [];
  const dirtyRes = runCmd('git', ['status', '--porcelain']);
  const dirtyFiles = dirtyRes.stdout
    ? dirtyRes.stdout.split(/\r?\n/).map((l) => l.slice(3).trim().replace(/\\/g, '/')).filter(Boolean)
    : [];

  const allowedRegexes = (repairContract.allowed_paths || []).map(globToRegex);
  const forbiddenRegexes = (repairContract.forbidden_paths || []).map(globToRegex);

  const violations = [];
  if (changed.length === 0) {
    violations.push('No committed changes found relative to base revision.');
  }
  for (const file of changed) {
    if (forbiddenRegexes.some((rx) => rx.test(file))) {
      violations.push(`Forbidden path modified: ${file}`);
    } else if (!allowedRegexes.some((rx) => rx.test(file))) {
      violations.push(`Path outside allowed_paths: ${file}`);
    }
  }
  if (dirtyFiles.length > 0) {
    violations.push(`Uncommitted working tree files: ${dirtyFiles.join(', ')}`);
  }

  return {
    status: violations.length === 0 ? 'PASS' : 'FAIL',
    duration_ms: Date.now() - start,
    changed_files: changed,
    details: violations.length === 0
      ? `All ${changed.length} changed file(s) strictly within allowed_paths.`
      : violations.join(' | '),
  };
}

const checks = {};
const evidenceRefs = [];

console.log('Running build...');
const buildRes = runNpmScript('build');
checks.build = {
  status: buildRes.ok ? 'PASS' : 'FAIL',
  duration_ms: buildRes.durationMs,
  details: buildRes.ok ? 'Backend and frontend builds succeeded.' : buildRes.stderr || buildRes.stdout.slice(-400),
};

console.log('Running lint...');
const lintRes = runNpmScript('lint');
checks.lint = {
  status: lintRes.ok ? 'PASS' : 'FAIL',
  duration_ms: lintRes.durationMs,
  details: lintRes.ok ? 'oxlint passed with 0 errors.' : lintRes.stderr || lintRes.stdout.slice(-400),
};

console.log('Running unit & API tests...');
const unitRes = runNpmScript('test:unit');
checks.unit_api_tests = {
  status: unitRes.ok ? 'PASS' : 'FAIL',
  duration_ms: unitRes.durationMs,
  details: unitRes.ok ? 'Vitest suite passed.' : unitRes.stderr || unitRes.stdout.slice(-400),
};

console.log(`Running original failing test (${targetProject})...`);
const targetRes = runPlaywright(targetProject);
if (targetRes.reportRef) evidenceRefs.push(targetRes.reportRef);
checks.original_failing_test = {
  status: targetRes.ok ? 'PASS' : 'FAIL',
  duration_ms: targetRes.durationMs,
  project: targetProject,
  details: targetRes.details,
};

console.log(`Running healthy control (${controlProject})...`);
const controlRes = runPlaywright(controlProject);
if (controlRes.reportRef) evidenceRefs.push(controlRes.reportRef);
checks.healthy_control = {
  status: controlRes.ok ? 'PASS' : 'FAIL',
  duration_ms: controlRes.durationMs,
  project: controlProject,
  details: controlRes.details,
};

console.log(`Running regression suite (${regressionProject})...`);
const regRes = runPlaywright(regressionProject);
if (regRes.reportRef) evidenceRefs.push(regRes.reportRef);
checks.regression_suite = {
  status: regRes.ok ? 'PASS' : 'FAIL',
  duration_ms: regRes.durationMs,
  project: regressionProject,
  details: `${regRes.details} (Note: WebKit/mobile-safari skipped locally due to missing nghttp3.dll; firefox not part of local smoke run.)`,
};

console.log(`Running diff_guard against ${baseRef}...`);
checks.diff_guard = checkDiffGuard();

const hasSonarConfig = fs.existsSync(path.join(ROOT, 'sonar-project.properties'));
const hasSonarToken = Boolean(process.env.SONAR_TOKEN);
checks.sonarqube_gate = {
  status: hasSonarConfig && hasSonarToken ? 'PENDING' : 'UNAVAILABLE',
  duration_ms: 0,
  details: hasSonarConfig && hasSonarToken
    ? 'SonarQube Cloud config/token detected; external CI gate polling is pending.'
    : 'SONAR_TOKEN or sonar-project.properties not configured in local environment.',
};

const localRequired = [
  'build',
  'lint',
  'unit_api_tests',
  'original_failing_test',
  'healthy_control',
  'regression_suite',
  'diff_guard',
];
const allLocalPassed = localRequired.every((name) => checks[name]?.status === 'PASS');
const finalStatus = allLocalPassed ? 'VERIFIED_AWAITING_REVIEW' : 'ESCALATED';

const baseSha = runCmd('git', ['rev-parse', baseRef]).stdout || baseRef;
const headSha = runCmd('git', ['rev-parse', 'HEAD']).stdout || 'unknown';
const branch = runCmd('git', ['branch', '--show-current']).stdout || 'unknown';

const patchPath = path.join(repairDir, 'candidate.patch');
if (fs.existsSync(patchPath)) evidenceRefs.push(relPath(patchPath));

const summary = {
  incident_id: incidentId,
  attempt,
  branch,
  base_revision: baseSha,
  candidate_revision: headSha,
  final_status: finalStatus,
  sonarqube_merge_gate_clear: checks.sonarqube_gate.status === 'PASS',
  checks,
  evidence_refs: evidenceRefs,
  timestamp: new Date().toISOString(),
};

const summaryPath = path.join(verifyDir, 'summary.json');
fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');

const checkpoint = {
  incident_id: incidentId,
  attempt,
  idempotency_key: `${incidentId}-attempt-${attempt}-${baseSha.slice(0, 7)}`,
  stage: 'verification_completed',
  repair_branch: branch,
  base_revision: baseSha,
  candidate_revision: headSha,
  final_status: finalStatus,
  summary_ref: relPath(summaryPath),
  updated_at: summary.timestamp,
};
const checkpointPath = path.join(checkpointDir, `${incidentId}.json`);
fs.writeFileSync(checkpointPath, JSON.stringify(checkpoint, null, 2) + '\n', 'utf8');

console.log(`Wrote ${relPath(summaryPath)} (final_status=${finalStatus})`);
console.log(`Wrote ${relPath(checkpointPath)}`);
if (!allLocalPassed) process.exit(1);
