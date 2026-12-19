import fs from 'node:fs';
import path from 'node:path';

const target = path.resolve(
  process.env.SQLITE_DB_PATH || process.env.DATABASE_PATH || path.join('backend', 'data', 'nightmart-e2e-test.db')
);

for (const file of [target, `${target}-wal`, `${target}-shm`]) {
  fs.rmSync(file, { force: true });
}

console.log(`Reset E2E database: ${target}`);