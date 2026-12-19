import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightmart-api-'));
const dbPath = path.join(tempDir, 'test.db');

process.env.NODE_ENV = 'test';
process.env.SQLITE_DB_PATH = dbPath;
process.env.SESSION_SECRET = 'unit-test-session-secret-with-at-least-32-chars';
process.env.ENABLE_CHECKOUT_FAILURE_SIMULATION = 'true';
process.env.CHECKOUT_SIMULATION_TOKEN = 'unit-test-sim-token-2026';

let server: Server;
let baseUrl: string;
let closeDb: () => void;

async function api<T>(
  endpoint: string,
  options: RequestInit = {},
  token?: string
): Promise<{ status: number; body: T; requestId: string | null }> {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const body = (await res.json()) as T;
  return { status: res.status, body, requestId: res.headers.get('X-Request-Id') };
}

beforeAll(async () => {
  const { db, initializeDatabase, closeDatabase } = await import('../../backend/src/db/database.js');
  const { seedProducts } = await import('../../backend/src/db/seedData.js');
  const { createApp } = await import('../../backend/src/app.js');

  closeDb = closeDatabase;
  initializeDatabase();
  seedProducts(db);

  server = createApp().listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  server?.closeAllConnections?.();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  closeDb?.();
  fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 });
});

describe('NightMart API integration', () => {
  it('returns healthy status across all components with X-Request-Id', async () => {
    const res = await api<{ status: string; components: Array<{ component: string; status: string }> }>('/api/health');
    expect(res.status).toBe(200);
    expect(res.requestId).toBeTruthy();
    expect(res.body.status).toBe('healthy');
    expect(res.body.components).toHaveLength(6);
    expect(res.body.components.every((c) => c.status === 'healthy')).toBe(true);
  });

  it('returns 404 for unknown health component', async () => {
    const res = await api<{ error: { code: string } }>('/api/health/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('UNKNOWN_COMPONENT');
  });

  it('registers users, protects simulation, checks out atomically, and isolates orders', async () => {
    const regA = await api<{ token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Alice Test', email: 'alice@example.com', password: 'Password123!' }),
    });
    expect(regA.status).toBe(201);
    const tokenA = regA.body.token;

    const dup = await api<{ error: { code: string } }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Alice Again', email: 'alice@example.com', password: 'Password123!' }),
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_EXISTS');

    const emptyCheckout = await api<{ error: { code: string } }>('/api/checkout', { method: 'POST' }, tokenA);
    expect(emptyCheckout.status).toBe(400);
    expect(emptyCheckout.body.error.code).toBe('EMPTY_CART');

    const catalogBefore = await api<{ products: Array<{ id: number; price: number; stock: number }> }>('/api/products');
    expect(catalogBefore.status).toBe(200);
    const target = catalogBefore.body.products[0];

    const addCart = await api('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ productId: target.id, quantity: 2 }),
    }, tokenA);
    expect(addCart.status).toBeLessThan(300);

    const simNoToken = await api<{ error: { code: string } }>('/api/checkout', {
      method: 'POST',
      headers: { 'x-nightmart-simulate-checkout-failure': 'true' },
    }, tokenA);
    expect(simNoToken.status).toBe(403);
    expect(simNoToken.body.error.code).toBe('SIMULATION_UNAUTHORIZED');

    const simValid = await api<{ error: { code: string } }>('/api/checkout', {
      method: 'POST',
      headers: {
        'x-nightmart-simulate-checkout-failure': 'true',
        'x-nightmart-simulation-token': 'unit-test-sim-token-2026',
      },
    }, tokenA);
    expect(simValid.status).toBe(503);
    expect(simValid.body.error.code).toBe('CHECKOUT_SIMULATED_FAILURE');

    const orderRes = await api<{ order: { id: number; status: string; total: number } }>(
      '/api/checkout',
      { method: 'POST' },
      tokenA
    );
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.order.status).toBe('confirmed');
    expect(orderRes.body.order.total).toBe(Number((target.price * 2).toFixed(2)));

    const catalogAfter = await api<{ products: Array<{ id: number; stock: number }> }>('/api/products');
    const updated = catalogAfter.body.products.find((p) => p.id === target.id);
    expect(updated?.stock).toBe(target.stock - 2);

    const regB = await api<{ token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Bob Test', email: 'bob@example.com', password: 'Password123!' }),
    });
    const crossUser = await api<{ error: { code: string } }>(
      `/api/checkout/orders/${orderRes.body.order.id}`,
      {},
      regB.body.token
    );
    expect(crossUser.status).toBe(404);
    expect(crossUser.body.error.code).toBe('ORDER_NOT_FOUND');
  });
});