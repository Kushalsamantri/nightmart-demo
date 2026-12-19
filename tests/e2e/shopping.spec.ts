
import { test, expect } from '@playwright/test';

test('complete NightMart customer shopping journey', async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;

  await page.goto('/');
  await expect(page.getByRole('heading', { name: /shop beyond/i })).toBeVisible();

  await page.getByRole('button', { name: 'Shop', exact: true }).click();

  const firstProduct = page.locator('.product-card').first();
  await expect(firstProduct).toBeVisible();

  const productName = await firstProduct.locator('h3').innerText();

  // Register and authenticate customer.
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.getByRole('button', { name: 'Register', exact: true }).click();

  await page.getByPlaceholder('Full name').fill('NightMart E2E');
  await page.getByPlaceholder('Email address').fill(email);
  await page.getByPlaceholder('Password').fill('NightMartTest123!');
  await page.getByRole('button', { name: /create account/i }).click();

  await expect(page.getByRole('button', { name: /logout/i })).toBeVisible();

  // Add product to cart.
  await firstProduct.getByRole('button', { name: /\+ add/i }).click();
  await expect(page.getByText(/added to your cart/i)).toBeVisible();

  await page.getByRole('button', { name: /bag/i }).click();
  await expect(page.getByRole('heading', { name: /shopping bag/i })).toBeVisible();
  await expect(page.getByText(productName, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /place order/i })).toBeVisible();

  // Attempt simulation while it is disabled.
  const checkoutResponse = page.waitForResponse(response =>
    response.url().includes('/api/checkout') &&
    response.request().method() === 'POST'
  );

  await page.route('**/api/checkout', async route => {
    const response = await route.fetch({
      headers: {
        ...route.request().headers(),
        'x-nightmart-simulate-checkout-failure': 'true'
      }
    });

    await route.fulfill({ response });
  });

  await page.getByRole('button', { name: /place order/i }).click();

  const simulationResult = await checkoutResponse;

  expect(simulationResult.status()).toBe(403);

  const simulationBody = await simulationResult.json();
  expect(simulationBody.error.code).toBe('SIMULATION_UNAUTHORIZED');

  // Remove interception. The cart should still be available.
  await page.unroute('**/api/checkout');

  await expect(page.getByRole('heading', { name: /shopping bag/i })).toBeVisible();
  await expect(page.getByText(productName, { exact: true })).toBeVisible();

  // Normal checkout must still succeed.
  await page.getByRole('button', { name: /place order/i }).click();

  await expect(page.getByRole('heading', { name: /order history/i })).toBeVisible();
  await expect(page.locator('.order-card').first()).toBeVisible();
  await expect(page.locator('.order-status').first()).toHaveText('confirmed');
});
