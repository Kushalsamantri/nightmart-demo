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

const taskPath = getFlag('--task', '');
if (!taskPath || !fs.existsSync(taskPath)) {
  console.error('Usage: node scripts/repair-worker.mjs --task <path/to/task.json> [--dry-run] [--tirion-flag --prompt] [--force]');
  process.exit(1);
}

const dryRun = args.includes('--dry-run');
const force = args.includes('--force');
const tirionFlag = getFlag('--tirion-flag', process.env.TIRION_PROMPT_FLAG || '--prompt');

const contract = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'contracts', 'repair-task.json'), 'utf8'));
const task = JSON.parse(fs.readFileSync(taskPath, 'utf8'));

for (const field of contract.required_fields || []) {
  if (task[field] === undefined || task[field] === null) {
    console.error(`repair-task validation failed: missing required field '${field}'`);
    process.exit(1);
  }
}

const incidentId = task.incident_id;
const attempt = Number(task.attempt);
const baseRev = task.base_revision;
const branchName = `repair/${incidentId}-attempt-${attempt}`;
const repairDir = path.join(ROOT, 'artifacts', incidentId, 'repair', `attempt-${attempt}`);
const worktreeRoot = path.resolve(ROOT, '..', 'nightmart-worktrees');
const worktreeDir = path.join(worktreeRoot, `${incidentId}-attempt-${attempt}`);
const checkpointPath = path.join(ROOT, 'artifacts', 'checkpoints', `${incidentId}.json`);
const resultPath = path.join(repairDir, 'result.json');
fs.mkdirSync(repairDir, { recursive: true });

if (!force && fs.existsSync(checkpointPath) && fs.existsSync(resultPath)) {
  const prev = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'));
  if (prev.repair_idempotency_key === task.idempotency_key && prev.repair_completed) {
    console.log(`Skipping completed repair for idempotency_key=${task.idempotency_key}`);
    process.exit(0);
  }
}

function runGit(gitArgs, cwd = ROOT) {
  return spawnSync('git', gitArgs, { cwd, encoding: 'utf8', maxBuffer: 25 * 1024 * 1024 });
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

fs.mkdirSync(worktreeRoot, { recursive: true });
if (!fs.existsSync(worktreeDir)) {
  const branchCheck = runGit(['rev-parse', '--verify', branchName]);
  const wtArgs =
    branchCheck.status === 0
      ? ['worktree', 'add', worktreeDir, branchName]
      : ['worktree', 'add', '-b', branchName, worktreeDir, baseRev];
  const wt = runGit(wtArgs);
  if (wt.status !== 0) {
    console.error(`Failed to create worktree: ${wt.stderr || wt.stdout}`);
    process.exit(1);
  }
}

const reproSrc = path.join(ROOT, 'artifacts', incidentId, 'reproduction', 'result.json');
if (fs.existsSync(reproSrc)) {
  fs.mkdirSync(path.join(repairDir, 'baseline-evidence'), { recursive: true });
  fs.copyFileSync(reproSrc, path.join(repairDir, 'baseline-evidence', 'reproduction-result.json'));
}

const prompt = [
  `Night Shift bounded repair task for ${incidentId} (attempt ${attempt}).`,
  `Failing test: ${task.failing_test_id}`,
  `Control result: ${task.control_result}`,
  `Expected: ${task.expected}`,
  `Actual: ${task.actual}`,
  `Request IDs: ${(task.request_ids || []).join(', ') || 'none'}`,
  `Allowed paths: ${(task.allowed_paths || []).join(', ')}`,
  `Forbidden paths: ${(task.forbidden_paths || []).join(', ')}`,
  `Never modify checkout.ts simulation guardrail checks (x-nightmart-simulate-checkout-failure, ENABLE_CHECKOUT_FAILURE_SIMULATION, CHECKOUT_SIMULATION_TOKEN, timingSafeEqual).`,
  `Acceptance criteria:\n- ${(task.acceptance_criteria || []).join('\n- ')}`,
  `IMPORTANT: Do NOT run npm install, npm run build, node scripts/reproduce.mjs, or git commit. Node modules are not installed in this isolated worktree, and an independent verifier runs build/lint/tests after you exit. Inspect only the relevant files, apply the minimal code fix directly, and stop.`,
].join('\n');

fs.writeFileSync(path.join(repairDir, 'prompt.txt'), prompt + '\n', 'utf8');

if (dryRun) {
  console.log(`DRY RUN complete. Worktree ready at: ${worktreeDir} (branch ${branchName})`);
  process.exit(0);
}

const explicitCandidates = [
  process.env.TIRION_BIN,
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'tirion', 'tirion.exe'),
].filter(Boolean);
const tirionBin = explicitCandidates.find((c) => fs.existsSync(c)) || 'tirion';

const tirionRes = spawnSync(tirionBin, [tirionFlag, prompt], {
  cwd: worktreeDir,
  encoding: 'utf8',
  timeout: 600000,
  maxBuffer: 25 * 1024 * 1024,
});
fs.writeFileSync(
  path.join(repairDir, 'tirion.log'),
  `EXIT=${tirionRes.status}\n--- STDOUT ---\n${tirionRes.stdout || ''}\n--- STDERR ---\n${tirionRes.stderr || ''}\n`,
  'utf8'
);

const statusRes = runGit(['status', '--porcelain'], worktreeDir);
const dirtyFiles = (statusRes.stdout || '')
  .split(/\r?\n/)
  .map((l) => l.slice(3).trim().replace(/\\/g, '/'))
  .filter(Boolean);

const committedRes = runGit(['diff', '--name-only', `${baseRev}..HEAD`], worktreeDir);
const committedFiles = (committedRes.stdout || '')
  .split(/\r?\n/)
  .map((l) => l.trim().replace(/\\/g, '/'))
  .filter(Boolean);

const changed = Array.from(new Set([...committedFiles, ...dirtyFiles]));

const allowedRx = (task.allowed_paths || []).map(globToRegex);
const forbiddenRx = (task.forbidden_paths || []).map(globToRegex);
const violations = [];
for (const file of changed) {
  if (forbiddenRx.some((rx) => rx.test(file))) violations.push(`Forbidden path: ${file}`);
  else if (!allowedRx.some((rx) => rx.test(file))) violations.push(`Outside allowed_paths: ${file}`);
}

if (changed.includes('backend/src/routes/checkout.ts')) {
  const coDiff = runGit(['diff', '-U0', baseRev, '--', 'backend/src/routes/checkout.ts'], worktreeDir).stdout || '';
  if (/x-nightmart-simulate-checkout-failure|CHECKOUT_SIMULATION_TOKEN|ENABLE_CHECKOUT_FAILURE_SIMULATION|SIMULATION_UNAUTHORIZED|SIMULATION_NOT_ALLOWED|timingSafeEqual/.test(coDiff)) {
    violations.push('Forbidden edit to checkout.ts simulation guardrail.');
  }
}

let candidateCommit = null;
let status = 'ESCALATED';
if (tirionRes.status === 0 && changed.length > 0 && violations.length === 0) {
  if (dirtyFiles.length > 0) {
    runGit(['add', ...dirtyFiles], worktreeDir);
    const commit = runGit(['commit', '-m', `fix(${incidentId.toLowerCase()}): bounded tirion repair attempt ${attempt}`], worktreeDir);
    if (commit.status === 0) {
      candidateCommit = (runGit(['rev-parse', 'HEAD'], worktreeDir).stdout || '').trim();
      status = 'CANDIDATE_READY';
    }
  } else {
    candidateCommit = (runGit(['rev-parse', 'HEAD'], worktreeDir).stdout || '').trim();
    status = 'CANDIDATE_READY';
  }
}

const patchRes = runGit(['diff', baseRev], worktreeDir);
fs.writeFileSync(path.join(repairDir, 'candidate.patch'), patchRes.stdout || '', 'utf8');

const result = {
  incident_id: incidentId,
  attempt,
  idempotency_key: task.idempotency_key,
  branch: branchName,
  worktree: worktreeDir,
  base_revision: baseRev,
  candidate_revision: candidateCommit,
  status,
  tirion_exit_code: tirionRes.status,
  changed_files: changed,
  violations,
  patch_ref: path.relative(ROOT, path.join(repairDir, 'candidate.patch')).replace(/\\/g, '/'),
  log_ref: path.relative(ROOT, path.join(repairDir, 'tirion.log')).replace(/\\/g, '/'),
  timestamp: new Date().toISOString(),
};
writeJsonAtomic(resultPath, result);

const prevCp = fs.existsSync(checkpointPath) ? JSON.parse(fs.readFileSync(checkpointPath, 'utf8')) : {};
writeJsonAtomic(checkpointPath, {
  ...prevCp,
  incident_id: incidentId,
  attempt,
  stage: status === 'CANDIDATE_READY' ? 'repair_completed' : 'repair_escalated',
  repair_completed: status === 'CANDIDATE_READY',
  repair_idempotency_key: task.idempotency_key,
  repair_branch: branchName,
  candidate_revision: candidateCommit,
  repair_ref: path.relative(ROOT, resultPath).replace(/\\/g, '/'),
  updated_at: result.timestamp,
});

console.log(`Repair worker finished: status=${status}, branch=${branchName}, changed=${changed.length}, violations=${violations.length}`);
if (status !== 'CANDIDATE_READY') process.exit(1);