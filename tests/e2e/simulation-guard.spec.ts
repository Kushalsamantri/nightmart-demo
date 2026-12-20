import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

test('checkout simulation guardrails preserve cart on 403 and 503', async ({ page }, testInfo) => {
  const email = `e2e-guard-${testInfo.project.name}-${randomUUID()}@example.com`;
  const simToken = process.env.CHECKOUT_SIMULATION_TOKEN ?? '';
  expect(simToken.length).toBeGreaterThan(0);

  const reg = await page.request.post('/api/auth/register', {
    data: { name: 'Guard User', email, password: 'NightMartTest123!' },
  });
  expect(reg.status()).toBe(201);
  const { token } = (await reg.json()) as { token: string };
  const auth = { Authorization: `Bearer ${token}` };

  const productsRes = await page.request.get('/api/products');
  expect(productsRes.status()).toBe(200);
  const { products } = (await productsRes.json()) as { products: Array<{ id: number }> };

  const addRes = await page.request.post('/api/cart/items', {
    headers: auth,
    data: { productId: products[0].id, quantity: 1 },
  });
  expect(addRes.status()).toBe(200);

  const unauthSim = await page.request.post('/api/checkout', {
    headers: { ...auth, 'x-nightmart-simulate-checkout-failure': 'true' },
  });
  expect(unauthSim.status()).toBe(403);
  expect(((await unauthSim.json()) as { error: { code: string } }).error.code).toBe('SIMULATION_UNAUTHORIZED');

  const cartAfter403 = (await (await page.request.get('/api/cart', { headers: auth })).json()) as { total_items: number };
  expect(cartAfter403.total_items).toBe(1);

  const authSim = await page.request.post('/api/checkout', {
    headers: {
      ...auth,
      'x-nightmart-simulate-checkout-failure': 'true',
      'x-nightmart-simulation-token': simToken,
    },
  });
  expect(authSim.status()).toBe(503);
  expect(((await authSim.json()) as { error: { code: string } }).error.code).toBe('CHECKOUT_SIMULATED_FAILURE');

  const cartAfter503 = (await (await page.request.get('/api/cart', { headers: auth })).json()) as { total_items: number };
  expect(cartAfter503.total_items).toBe(1);
});