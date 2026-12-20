import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const args = process.argv.slice(2);

function getFlag(name, fallback) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

const incidentId = getFlag('--incident-id', getFlag('--incident', 'INC-001'));
const attempt = Number(getFlag('--attempt', '1'));
const baseRef = getFlag('--base', 'incident/INC-001-webkit-checkout');
const force = args.includes('--force');

const incidentPath = path.join(ROOT, 'docs', 'incidents', `${incidentId}.json`);
const repairContractPath = path.join(ROOT, 'docs', 'contracts', 'repair-task.json');
const incident = fs.existsSync(incidentPath)
  ? JSON.parse(fs.readFileSync(incidentPath, 'utf8'))
  : {
      incident_id: incidentId,
      target_cohort: { project: 'mobile-safari-emulated' },
      control_cohort: { project: 'chromium' },
    };
const repairContract = JSON.parse(fs.readFileSync(repairContractPath, 'utf8'));

const targetProject = incident.local_reproduction_project || incident.target_cohort.project;
const controlProject = incident.control_cohort.project;
const regressionProject = 'mobile-chrome';

const verifyDir = path.join(ROOT, 'artifacts', incidentId, 'verification', `attempt-${attempt}`);
const repairDir = path.join(ROOT, 'artifacts', incidentId, 'repair', `attempt-${attempt}`);
const summaryPath = path.join(verifyDir, 'summary.json');
const checkpointPath = path.join(ROOT, 'artifacts', 'checkpoints', `${incidentId}.json`);
fs.mkdirSync(verifyDir, { recursive: true });

function relPath(p) {
  return path.relative(ROOT, path.resolve(ROOT, p)).replace(/\\/g, '/');
}

function runCmd(command, cmdArgs, opts = {}) {
  const start = Date.now();
  const res = spawnSync(command, cmdArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...opts.env },
    maxBuffer: 25 * 1024 * 1024,
  });
  return {
    ok: res.status === 0,
    exitCode: res.status ?? -1,
    durationMs: Date.now() - start,
    rawStdout: res.stdout || '',
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
  };
}

function runNpmScript(scriptName) {
  if (process.env.npm_execpath) {
    return runCmd(process.execPath, [process.env.npm_execpath, 'run', scriptName]);
  }
  if (process.platform === 'win32') {
    return runCmd('cmd.exe', ['/d', '/s', '/c', `npm run ${scriptName}`]);
  }
  return runCmd('npm', ['run', scriptName]);
}

const baseSha = runCmd('git', ['rev-parse', baseRef]).stdout || baseRef;
const headSha = runCmd('git', ['rev-parse', 'HEAD']).stdout || 'unknown';
const branch = runCmd('git', ['branch', '--show-current']).stdout || 'unknown';
const idempotencyKey = getFlag('--idempotency-key', `${incidentId}-verify-attempt-${attempt}-${headSha.slice(0, 7)}`);

if (!force && fs.existsSync(checkpointPath) && fs.existsSync(summaryPath)) {
  const existing = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'));
  if (existing.verification_idempotency_key === idempotencyKey && existing.verification_completed) {
    console.log(`Skipping completed verification for idempotency_key=${idempotencyKey}`);
    process.exit(0);
  }
}

function runPlaywright(project, specArgs = []) {
  const reset = runCmd(process.execPath, [path.join(ROOT, 'scripts', 'reset-e2e.mjs')]);
  if (!reset.ok) {
    return { ok: false, durationMs: reset.durationMs, details: `reset-e2e failed (exit ${reset.exitCode})`, reportRef: null };
  }
  const pwCli = path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
  const reportPath = path.join(verifyDir, `${project}.json`);
  const outDir = path.join(verifyDir, `${project}-results`);
  const res = runCmd(
    process.execPath,
    [pwCli, 'test', ...specArgs, `--project=${project}`, '--reporter=json', `--output=${outDir}`],
    { env: { PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath } }
  );
  return {
    ok: res.ok,
    durationMs: reset.durationMs + res.durationMs,
    details: res.ok ? `Playwright project '${project}' passed.` : `Playwright project '${project}' failed (exit ${res.exitCode}).`,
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
    return { status: 'FAIL', duration_ms: Date.now() - start, changed_files: [], details: `git diff failed: ${diffRes.stderr}` };
  }
  const changed = diffRes.stdout
    ? diffRes.stdout.split(/\r?\n/).map((f) => f.trim().replace(/\\/g, '/')).filter(Boolean)
    : [];
  const dirtyRes = runCmd('git', ['status', '--porcelain']);
  const dirtyFiles = dirtyRes.rawStdout
    ? dirtyRes.rawStdout
        .split(/\r?\n/)
        .filter((l) => l.length > 3)
        .map((l) => {
          const entry = l.slice(3);
          const arrow = entry.indexOf(' -> ');
          const file = arrow >= 0 ? entry.slice(arrow + 4) : entry;
          return file.replace(/^"(.*)"$/, '$1').replace(/\\/g, '/');
        })
    : [];

  const allowedRegexes = (repairContract.allowed_paths || []).map(globToRegex);
  const forbiddenRegexes = (repairContract.forbidden_paths || []).map(globToRegex);
  const violations = [];

  if (changed.length === 0) violations.push('No committed changes relative to base revision.');
  for (const file of changed) {
    if (forbiddenRegexes.some((rx) => rx.test(file))) {
      violations.push(`Forbidden path modified: ${file}`);
    } else if (!allowedRegexes.some((rx) => rx.test(file))) {
      violations.push(`Path outside allowed_paths: ${file}`);
    }
  }
  if (changed.includes('backend/src/routes/checkout.ts')) {
    const patch = runCmd('git', ['diff', '-U0', `${baseRef}..HEAD`, '--', 'backend/src/routes/checkout.ts']).stdout;
    const guardTokens = [
      'x-nightmart-simulate-checkout-failure',
      'x-nightmart-simulation-token',
      'ENABLE_CHECKOUT_FAILURE_SIMULATION',
      'CHECKOUT_SIMULATION_TOKEN',
      'SIMULATION_NOT_ALLOWED',
      'SIMULATION_UNAUTHORIZED',
      'timingSafeEqual',
    ];
    if (guardTokens.some((tok) => patch.includes(tok))) {
      violations.push('Forbidden edit to checkout.ts simulation guardrail logic.');
    }
  }
  if (dirtyFiles.length > 0) violations.push(`Uncommitted working tree files: ${dirtyFiles.join(', ')}`);

  return {
    status: violations.length === 0 ? 'PASS' : 'FAIL',
    duration_ms: Date.now() - start,
    changed_files: changed,
    details: violations.length === 0 ? `All ${changed.length} changed file(s) strictly allowed.` : violations.join(' | '),
  };
}

function readSonarProjectKey() {
  const envKey = process.env.SONAR_PROJECT_KEY?.trim();
  if (envKey) return envKey;
  const propsPath = path.join(ROOT, 'sonar-project.properties');
  if (!fs.existsSync(propsPath)) return null;
  const match = fs.readFileSync(propsPath, 'utf8').match(/^sonar\.projectKey=(.+)$/m);
  const val = match?.[1]?.trim();
  return val && !val.startsWith('REPLACE_') ? val : null;
}

function readSonarPolicy() {
  const defaults = { pollIntervalSec: 15, maxWaitSec: 300 };
  const policyPath = path.join(ROOT, 'docs', 'contracts', 'omega-policy.json');
  if (!fs.existsSync(policyPath)) return defaults;
  try {
    const cfg = JSON.parse(fs.readFileSync(policyPath, 'utf8'));
    return {
      pollIntervalSec: Number(cfg.sonarqube_poll_interval_seconds) || defaults.pollIntervalSec,
      maxWaitSec: Number(cfg.sonarqube_max_wait_seconds) || defaults.maxWaitSec,
    };
  } catch {
    return defaults;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function checkSonarGate() {
  const token = process.env.SONAR_TOKEN?.trim();
  const projectKey = readSonarProjectKey();
  const missing = [];
  if (!token) missing.push('SONAR_TOKEN');
  if (!projectKey) missing.push('sonar.projectKey');
  if (missing.length > 0) {
    return { status: 'UNAVAILABLE', duration_ms: 0, details: `Missing SonarQube configuration: ${missing.join(', ')}.` };
  }

  const pr = process.env.SONAR_PR_NUMBER?.trim();
  const targetBranch =
    branch !== 'unknown'
      ? branch
      : process.env.GITHUB_HEAD_REF?.trim() || process.env.GITHUB_REF_NAME?.trim() || '';
  if (!pr && !targetBranch) {
    return { status: 'UNAVAILABLE', duration_ms: 0, details: 'Detached HEAD and no SONAR_PR_NUMBER set.' };
  }

  const params = new URLSearchParams({ projectKey });
  if (pr) params.set('pullRequest', pr);
  else params.set('branch', targetBranch);

  const targetLabel = pr ? `PR #${pr}` : `branch ${targetBranch}`;
  const url = `https://sonarcloud.io/api/qualitygates/project_status?${params.toString()}`;
  const { pollIntervalSec, maxWaitSec } = readSonarPolicy();
  const start = Date.now();
  const deadline = start + maxWaitSec * 1000;
  let lastStatus = 'UNAVAILABLE';
  let lastDetail = 'No response received.';

  while (true) {
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 401 || res.status === 403) {
        return { status: 'UNAVAILABLE', duration_ms: Date.now() - start, details: `SonarQube auth rejected (HTTP ${res.status}).` };
      }
      if (res.ok) {
        const data = await res.json();
        const gate = data?.projectStatus?.status;
        if (gate === 'OK') return { status: 'PASS', duration_ms: Date.now() - start, details: `Quality gate OK (${projectKey}, ${targetLabel}).` };
        if (gate === 'ERROR' || gate === 'WARN') {
          return { status: 'FAIL', duration_ms: Date.now() - start, details: `Quality gate ${gate} (${projectKey}, ${targetLabel}).` };
        }
        lastStatus = 'PENDING';
        lastDetail = `Quality gate state: ${gate || 'NONE'}`;
      } else if (res.status === 404 || res.status >= 500) {
        lastStatus = 'UNAVAILABLE';
        lastDetail = `SonarQube API HTTP ${res.status}`;
      } else {
        return { status: 'UNAVAILABLE', duration_ms: Date.now() - start, details: `SonarQube API HTTP ${res.status}` };
      }
    } catch (err) {
      lastStatus = 'UNAVAILABLE';
      lastDetail = err instanceof Error ? err.message : 'SonarQube request failed';
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return {
        status: lastStatus,
        duration_ms: Date.now() - start,
        details: `Timed out waiting for SonarQube (${targetLabel}) after ${maxWaitSec}s: ${lastDetail}`,
      };
    }
    const waitMs = Math.min(pollIntervalSec * 1000, remainingMs);
    console.log(`Waiting on SonarQube (${targetLabel}): ${lastDetail}; retrying in ${Math.round(waitMs / 1000)}s...`);
    await sleep(waitMs);
  }
}

const checks = {};
const evidenceRefs = [];

console.log('Running build...');
const buildRes = runNpmScript('build');
checks.build = { status: buildRes.ok ? 'PASS' : 'FAIL', duration_ms: buildRes.durationMs, details: buildRes.ok ? 'Backend and frontend builds succeeded.' : buildRes.stderr || buildRes.stdout.slice(-400) };

console.log('Running lint...');
const lintRes = runNpmScript('lint');
checks.lint = { status: lintRes.ok ? 'PASS' : 'FAIL', duration_ms: lintRes.durationMs, details: lintRes.ok ? 'oxlint passed with 0 errors.' : lintRes.stderr || lintRes.stdout.slice(-400) };

console.log('Running unit & API tests...');
const unitRes = runNpmScript('test:unit');
checks.unit_api_tests = { status: unitRes.ok ? 'PASS' : 'FAIL', duration_ms: unitRes.durationMs, details: unitRes.ok ? 'Vitest suite passed.' : unitRes.stderr || unitRes.stdout.slice(-400) };

console.log(`Running original failing test (${targetProject})...`);
const targetRes = runPlaywright(targetProject, ['tests/e2e/reproduce-checkout.spec.ts']);
if (targetRes.reportRef) evidenceRefs.push(targetRes.reportRef);
checks.original_failing_test = { status: targetRes.ok ? 'PASS' : 'FAIL', duration_ms: targetRes.durationMs, project: targetProject, details: targetRes.details };

console.log(`Running healthy control (${controlProject})...`);
const controlRes = runPlaywright(controlProject, ['tests/e2e/reproduce-checkout.spec.ts']);
if (controlRes.reportRef) evidenceRefs.push(controlRes.reportRef);
checks.healthy_control = { status: controlRes.ok ? 'PASS' : 'FAIL', duration_ms: controlRes.durationMs, project: controlProject, details: controlRes.details };

console.log(`Running regression suite (${regressionProject})...`);
const regRes = runPlaywright(regressionProject);
if (regRes.reportRef) evidenceRefs.push(regRes.reportRef);
checks.regression_suite = { status: regRes.ok ? 'PASS' : 'FAIL', duration_ms: regRes.durationMs, project: regressionProject, details: regRes.details };

console.log(`Running diff_guard against ${baseRef}...`);
checks.diff_guard = checkDiffGuard();

console.log('Checking SonarQube Cloud quality gate...');
checks.sonarqube_gate = await checkSonarGate();

const localRequired = ['build', 'lint', 'unit_api_tests', 'original_failing_test', 'healthy_control', 'regression_suite', 'diff_guard'];
const localChecksPass = localRequired.every((name) => checks[name]?.status === 'PASS');
const allChecksPass = Object.values(checks).every((c) => c.status === 'PASS');
const finalStatus = allChecksPass ? 'VERIFIED_AWAITING_REVIEW' : 'ESCALATED';

const patchPath = path.join(repairDir, 'candidate.patch');
if (fs.existsSync(patchPath)) evidenceRefs.push(relPath(patchPath));

const summary = {
  incident_id: incidentId,
  attempt,
  branch,
  base_revision: baseSha,
  candidate_revision: headSha,
  verification_workspace: 'current_clean_head',
  local_checks_status: localChecksPass ? 'PASS' : 'FAIL',
  sonarqube_merge_gate_clear: checks.sonarqube_gate.status === 'PASS',
  final_status: finalStatus,
  checks,
  evidence_refs: evidenceRefs,
  timestamp: new Date().toISOString(),
};

writeJsonAtomic(summaryPath, summary);

const prevCp = fs.existsSync(checkpointPath) ? JSON.parse(fs.readFileSync(checkpointPath, 'utf8')) : {};
writeJsonAtomic(checkpointPath, {
  ...prevCp,
  incident_id: incidentId,
  attempt,
  stage: 'verification_completed',
  verification_completed: true,
  verification_idempotency_key: idempotencyKey,
  repair_branch: branch,
  base_revision: baseSha,
  candidate_revision: headSha,
  local_checks_status: summary.local_checks_status,
  final_status: finalStatus,
  summary_ref: relPath(summaryPath),
  updated_at: summary.timestamp,
});

console.log(`Wrote ${relPath(summaryPath)} (local=${summary.local_checks_status}, sonar=${checks.sonarqube_gate.status}, final_status=${finalStatus})`);
if (!allChecksPass) process.exit(1);