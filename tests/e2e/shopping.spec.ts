import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

test('healthy NightMart customer shopping journey', async ({ page }, testInfo) => {
  const email = `e2e-shop-${testInfo.project.name}-${randomUUID()}@example.com`;

  await page.goto('/');
  await expect(page.getByRole('heading', { name: /shop beyond/i })).toBeVisible();
  await expect(page.getByTestId('health-badge')).toContainText(/api healthy/i);

  await page.getByRole('button', { name: 'Shop', exact: true }).click();
  const firstProduct = page.locator('.product-card').first();
  await expect(firstProduct).toBeVisible();
  const productName = await firstProduct.locator('h3').innerText();

  await firstProduct.locator('h3').click();
  await expect(page.getByTestId('product-details')).toBeVisible();
  await page.getByRole('button', { name: /back to shop/i }).click();
  await expect(firstProduct).toBeVisible();

  await page.getByRole('button', { name: /sign in/i }).click();
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await page.getByPlaceholder('Full name').fill('NightMart E2E');
  await page.getByPlaceholder('Email address').fill(email);
  await page.getByPlaceholder('Password').fill('NightMartTest123!');
  await page.getByRole('button', { name: /create account/i }).click();
  await expect(page.getByRole('button', { name: /logout/i })).toBeVisible();

  await firstProduct.getByRole('button', { name: /\+ add/i }).click();
  await expect(page.getByText(/added to your cart/i)).toBeVisible();

  await page.getByTestId('nav-cart').click();
  await expect(page.getByRole('heading', { name: /shopping bag/i })).toBeVisible();
  await expect(page.getByText(productName, { exact: true })).toBeVisible();

  await page.getByTestId('proceed-to-checkout').click();
  await expect(page.getByTestId('checkout-page')).toBeVisible();
  await page.getByTestId('shipping-name').fill('NightMart E2E');
  await page.getByTestId('shipping-address').fill('123 Demo Street');
  await page.getByTestId('shipping-city').fill('Bengaluru');
  await page.getByTestId('shipping-postal').fill('560001');
  await page.getByTestId('place-order').click();

  await expect(page.getByTestId('order-result')).toBeVisible();
  await expect(page.getByRole('heading', { name: /order confirmed/i })).toBeVisible();
  await expect(page.getByTestId('result-status')).toHaveText('confirmed');
  await expect(page.getByTestId('result-request-id')).not.toBeEmpty();

  await page.getByRole('button', { name: /view order history/i }).click();
  await expect(page.getByRole('heading', { name: /order history/i })).toBeVisible();
  await expect(page.locator('.order-card').first()).toBeVisible();
  await expect(page.locator('.order-status').first()).toHaveText('confirmed');
  await expect(page.locator('.order-card').first()).not.toContainText('Invalid Date');
});