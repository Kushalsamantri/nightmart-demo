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
  it('returns healthy status across all components and checks single/unknown component', async () => {
    const res = await api<{ status: string; components: Array<{ component: string; status: string }> }>('/api/health');
    expect(res.status).toBe(200);
    expect(res.requestId).toBeTruthy();
    expect(res.body.status).toBe('healthy');
    expect(res.body.components).toHaveLength(6);
    expect(res.body.components.every((c) => c.status === 'healthy')).toBe(true);

    const checkout = await api<{ status: string }>('/api/health/checkout');
    expect(checkout.status).toBe(200);
    expect(checkout.body.status).toBe('healthy');

    const unknown = await api<{ error: { code: string } }>('/api/health/does-not-exist');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('UNKNOWN_COMPONENT');
  });

  it('sanitizes x-request-id and rejects malformed JSON with 400 INVALID_JSON', async () => {
    const clean = await api('/api/health', { headers: { 'x-request-id': 'req_ok-1.2' } });
    expect(clean.requestId).toBe('req_ok-1.2');

    const bad = await api('/api/health', { headers: { 'x-request-id': 'bad id!!;drop' } });
    expect(bad.requestId).not.toBe('bad id!!;drop');
    expect(bad.requestId).toMatch(/^[0-9a-f-]{36}$/i);

    const malformed = await api<{ error: { code: string } }>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"email": broken',
    });
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_JSON');
  });

  it('serves product catalog, single product details, and 404 for missing product', async () => {
    const list = await api<{ products: Array<{ id: number; name: string }> }>('/api/products');
    expect(list.status).toBe(200);
    expect(list.body.products.length).toBe(6);

    const detail = await api<{ product: { id: number; name: string } }>(`/api/products/${list.body.products[0].id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.product.id).toBe(list.body.products[0].id);

    const missing = await api('/api/products/999999');
    expect(missing.status).toBe(404);
  });

  it('covers auth register, duplicate, login, invalid login, me, and logout', async () => {
    const reg = await api<{ token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Auth User', email: 'authflow@example.com', password: 'Password123!' }),
    });
    expect(reg.status).toBe(201);

    const dup = await api<{ error: { code: string } }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Dup User', email: 'authflow@example.com', password: 'Password123!' }),
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_EXISTS');

    const badLogin = await api<{ error: { code: string } }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'authflow@example.com', password: 'WrongPassword!' }),
    });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error.code).toBe('INVALID_CREDENTIALS');

    const login = await api<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'authflow@example.com', password: 'Password123!' }),
    });
    expect(login.status).toBe(200);

    const unauthMe = await api('/api/auth/me');
    expect(unauthMe.status).toBe(401);

    const me = await api<{ user: { email: string } }>('/api/auth/me', {}, login.body.token);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('authflow@example.com');

    const logout = await api('/api/auth/logout', { method: 'POST' }, login.body.token);
    expect(logout.status).toBe(200);

    const meAfter = await api('/api/auth/me', {}, login.body.token);
    expect(meAfter.status).toBe(401);
  });

  it('covers cart add/patch/stock-limit/delete, checkout simulation guards, atomic order, and isolation', async () => {
    expect((await api('/api/cart')).status).toBe(401);

    const regA = await api<{ token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Alice Test', email: 'alice@example.com', password: 'Password123!' }),
    });
    expect(regA.status).toBe(201);
    const tokenA = regA.body.token;

    const emptyCheckout = await api<{ error: { code: string } }>('/api/checkout', { method: 'POST' }, tokenA);
    expect(emptyCheckout.status).toBe(400);
    expect(emptyCheckout.body.error.code).toBe('EMPTY_CART');

    const catalogBefore = await api<{ products: Array<{ id: number; price: number; stock: number }> }>('/api/products');
    const target = catalogBefore.body.products[0];
    const second = catalogBefore.body.products[1];

    const overStock = await api<{ error: { code: string } }>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ productId: target.id, quantity: Math.min(target.stock + 1, 99) }),
    }, tokenA);
    expect(overStock.status).toBe(409);
    expect(overStock.body.error.code).toBe('INSUFFICIENT_STOCK');

    await api('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ productId: target.id, quantity: 1 }),
    }, tokenA);

    const patched = await api<{ total_items: number }>(`/api/cart/items/${target.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity: 2 }),
    }, tokenA);
    expect(patched.status).toBe(200);
    expect(patched.body.total_items).toBe(2);

    await api('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ productId: second.id, quantity: 1 }),
    }, tokenA);
    const removed = await api<{ total_items: number }>(`/api/cart/items/${second.id}`, {
      method: 'DELETE',
    }, tokenA);
    expect(removed.status).toBe(200);
    expect(removed.body.total_items).toBe(2);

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

    const cartIntact = await api<{ total_items: number }>('/api/cart', {}, tokenA);
    expect(cartIntact.body.total_items).toBe(2);

    const orderRes = await api<{ order: { id: number; status: string; total: number } }>(
      '/api/checkout',
      { method: 'POST' },
      tokenA
    );
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.order.status).toBe('confirmed');
    expect(orderRes.body.order.total).toBe(Number((target.price * 2).toFixed(2)));

    const ordersList = await api<{ orders: Array<{ id: number }> }>('/api/checkout/orders', {}, tokenA);
    expect(ordersList.status).toBe(200);
    expect(ordersList.body.orders).toHaveLength(1);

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