import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightmart-sim-off-'));
process.env.NODE_ENV = 'test';
process.env.SQLITE_DB_PATH = path.join(tempDir, 'test.db');
process.env.SESSION_SECRET = 'unit-test-session-secret-with-at-least-32-chars';
process.env.ENABLE_CHECKOUT_FAILURE_SIMULATION = 'false';

let server: Server;
let baseUrl: string;
let closeDb: () => void;

beforeAll(async () => {
  const { initializeDatabase, closeDatabase } = await import('../../backend/src/db/database.js');
  const { createApp } = await import('../../backend/src/app.js');
  closeDb = closeDatabase;
  initializeDatabase();
  server = createApp().listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server?.closeAllConnections?.();
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  closeDb?.();
  fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 });
});

describe('Simulation guardrail when disabled', () => {
  it('returns 403 SIMULATION_NOT_ALLOWED', async () => {
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Sim Off', email: 'simoff@example.com', password: 'Password123!' }),
    });
    const { token } = (await reg.json()) as { token: string };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-nightmart-simulate-checkout-failure': 'true',
      },
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('SIMULATION_NOT_ALLOWED');
  });
});