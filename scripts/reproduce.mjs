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
const skipRun = args.includes('--skip-run');
const force = args.includes('--force');

const incidentPath = path.join(ROOT, 'docs', 'incidents', `${incidentId}.json`);
const incident = fs.existsSync(incidentPath)
  ? JSON.parse(fs.readFileSync(incidentPath, 'utf8'))
  : {
      incident_id: incidentId,
      target_cohort: { project: 'mobile-safari-emulated', browser: 'webkit', device: 'iPhone 14', simulated: true },
      control_cohort: { project: 'chromium', browser: 'chromium', device: 'Desktop Chrome', simulated: true },
    };

const targetProject = getFlag('--project', incident.local_reproduction_project || incident.target_cohort.project);
const controlProject = getFlag('--control', incident.control_cohort.project);
const specFile = getFlag('--spec', 'tests/e2e/reproduce-checkout.spec.ts');

const reproDir = path.join(ROOT, 'artifacts', incidentId, 'reproduction');
const resultPath = path.join(reproDir, 'result.json');
const checkpointPath = path.join(ROOT, 'artifacts', 'checkpoints', `${incidentId}.json`);
fs.mkdirSync(reproDir, { recursive: true });

const gitRev = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' });
const gitRevision = gitRev.status === 0 ? gitRev.stdout.trim() : 'unknown';
const idempotencyKey = getFlag('--idempotency-key', `${incidentId}-repro-${gitRevision.slice(0, 7)}-${targetProject}`);

if (!force && fs.existsSync(checkpointPath) && fs.existsSync(resultPath)) {
  const existing = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'));
  if (existing.reproduction_idempotency_key === idempotencyKey && existing.reproduction_completed) {
    console.log(`Skipping completed reproduction for idempotency_key=${idempotencyKey}`);
    process.exit(0);
  }
}

function runPlaywrightProject(project, jsonOutPath, outputDirName) {
  const reset = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'reset-e2e.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (reset.status !== 0) throw new Error(`reset-e2e failed (exit ${reset.status})`);

  const cliPath = path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
  const outputDir = path.join(reproDir, outputDirName);
  spawnSync(
    process.execPath,
    [cliPath, 'test', specFile, `--project=${project}`, '--reporter=json', `--output=${outputDir}`],
    {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: jsonOutPath },
    }
  );
}

function stripAnsi(text = '') {
  return text.replace(/\u001b\[[0-9;]*m/g, '');
}

function relPath(absOrRel) {
  if (!absOrRel) return null;
  return path.relative(ROOT, path.resolve(ROOT, absOrRel)).replace(/\\/g, '/');
}

function parseReport(jsonPath) {
  if (!fs.existsSync(jsonPath)) throw new Error(`Missing Playwright JSON report: ${jsonPath}`);
  const report = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const spec = report.suites?.[0]?.specs?.[0];
  const result = spec?.tests?.[0]?.results?.[0];
  if (!spec || !result) throw new Error(`Unexpected Playwright report shape in ${jsonPath}`);

  const controlResult =
    result.status === 'passed' ? 'passed' : result.status === 'skipped' ? 'skipped' : 'failed';

  return {
    testId: `${spec.file}::${spec.title}`,
    rawStatus: result.status,
    controlResult,
    durationMs: result.duration ?? Math.round(report.stats?.duration ?? 0),
    retries: result.retry ?? 0,
    errorMessage: stripAnsi(result.error?.message || '').split('\n').slice(0, 8).join('\n').trim(),
    attachments: (result.attachments || []).map((a) => ({
      name: a.name,
      path: relPath(a.path),
      contentType: a.contentType || null,
    })),
  };
}

function extractTraceTelemetry(traceRelPath) {
  const telemetry = { consoleErrors: [], failedRequests: [], requestIds: [] };
  if (!traceRelPath || process.platform !== 'win32') return telemetry;
  const traceAbs = path.join(ROOT, traceRelPath);
  if (!fs.existsSync(traceAbs)) return telemetry;

  const psScript = `
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [System.IO.Compression.ZipFile]::OpenRead($env:TRACE_PATH)
    try {
      foreach ($e in $zip.Entries) {
        if ($e.Name -match '\\.(trace|network)$') {
          $sr = New-Object System.IO.StreamReader($e.Open())
          Write-Output $sr.ReadToEnd()
          $sr.Dispose()
        }
      }
    } finally { $zip.Dispose() }
  `;
  try {
    const proc = spawnSync('powershell.exe', ['-NoProfile', '-Command', psScript], {
      env: { ...process.env, TRACE_PATH: traceAbs },
      encoding: 'utf8',
      maxBuffer: 25 * 1024 * 1024,
    });
    if (proc.status !== 0 || !proc.stdout) return telemetry;
    const consoleSet = new Set();
    const requestIdSet = new Set();
    const failedReqs = [];
    for (const line of proc.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (entry.type === 'console' && entry.messageType === 'error' && entry.text) consoleSet.add(entry.text);
      if (entry.type === 'resource-snapshot' && entry.snapshot) {
        const req = entry.snapshot.request || {};
        const res = entry.snapshot.response || {};
        for (const h of res.headers || []) {
          if (h.name?.toLowerCase() === 'x-request-id' && h.value) requestIdSet.add(h.value);
        }
        if (typeof res.status === 'number' && res.status >= 400) {
          failedReqs.push({ method: req.method || 'GET', url: req.url || '', status: res.status });
        }
      }
    }
    telemetry.consoleErrors = Array.from(consoleSet);
    telemetry.requestIds = Array.from(requestIdSet);
    telemetry.failedRequests = failedReqs;
  } catch { /* ignore */ }
  return telemetry;
}

const controlJsonPath = path.join(reproDir, `${controlProject}.json`);
const targetJsonPath = path.join(reproDir, `${targetProject}.json`);

if (!skipRun) {
  runPlaywrightProject(controlProject, controlJsonPath, `${controlProject}-results`);
  runPlaywrightProject(targetProject, targetJsonPath, `${targetProject}-results`);
}

const control = parseReport(controlJsonPath);
const target = parseReport(targetJsonPath);
const traceAttachment = target.attachments.find((a) => a.name === 'trace');
const telemetry = extractTraceTelemetry(traceAttachment?.path);

const output = {
  incident_id: incidentId,
  test_id: target.testId,
  git_revision: gitRevision,
  cohort: {
    ...incident.target_cohort,
    executed_project: targetProject,
    engine_used: targetProject === 'mobile-safari-emulated' ? 'chromium' : incident.target_cohort.browser,
  },
  control_cohort: incident.control_cohort,
  expected: "Order confirmation screen renders 'Order confirmed' with status 'confirmed' and a non-empty X-Request-Id.",
  actual: target.errorMessage || `Test finished with status: ${target.rawStatus}`,
  reproduced: target.controlResult === 'failed' && control.controlResult === 'passed',
  control_result: control.controlResult,
  request_ids: telemetry.requestIds,
  console_errors: telemetry.consoleErrors,
  failed_requests: telemetry.failedRequests,
  duration_ms: target.durationMs,
  retries: target.retries,
  evidence_refs: [
    relPath(controlJsonPath),
    relPath(targetJsonPath),
    ...target.attachments.map((a) => a.path).filter(Boolean),
  ],
  timestamp: new Date().toISOString(),
};

writeJsonAtomic(resultPath, output);

const prevCp = fs.existsSync(checkpointPath) ? JSON.parse(fs.readFileSync(checkpointPath, 'utf8')) : {};
writeJsonAtomic(checkpointPath, {
  ...prevCp,
  incident_id: incidentId,
  stage: 'reproduction_completed',
  reproduction_completed: true,
  reproduction_idempotency_key: idempotencyKey,
  reproduction_ref: relPath(resultPath),
  updated_at: output.timestamp,
});

console.log(`Wrote ${relPath(resultPath)} (reproduced=${output.reproduced}, control=${output.control_result})`);