import { test, expect } from '@playwright/test'

test('complete NightMart customer shopping journey', async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`

  // 1. Open store
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /shop beyond/i })).toBeVisible()

  // 2. Open shop and verify products
  await page.getByRole('button', { name: 'Shop', exact: true }).click()
  const firstProduct = page.locator('.product-card').first()
  await expect(firstProduct).toBeVisible()

  const productName = await firstProduct.locator('h3').innerText()

  // 3. Register a new customer
  await page.getByRole('button', { name: /sign in/i }).click()
  await page.getByRole('button', { name: 'Register', exact: true }).click()

  await page.getByPlaceholder('Full name').fill('NightMart E2E')
  await page.getByPlaceholder('Email address').fill(email)
  await page.getByPlaceholder('Password').fill('NightMartTest123!')
  await page.getByRole('button', { name: /create account/i }).click()

  await expect(page.getByRole('button', { name: /logout/i })).toBeVisible()

  // 4. Add product to bag
  await firstProduct.getByRole('button', { name: /\+ add/i }).click()
  await expect(page.getByText(/added to your cart/i)).toBeVisible()

  // 5. Open bag and verify item
  await page.getByRole('button', { name: /bag/i }).click()
  await expect(page.getByRole('heading', { name: /shopping bag/i })).toBeVisible()
  await expect(page.getByText(productName, { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /place order/i })).toBeVisible()

  // 6. Complete checkout
  await page.getByRole('button', { name: /place order/i }).click()

  // 7. Verify order history
  await expect(page.getByRole('heading', { name: /order history/i })).toBeVisible()
  await expect(page.locator('.order-card').first()).toBeVisible()
  await expect(page.locator('.order-status').first()).toHaveText('confirmed')
})
