import { test, expect } from '@playwright/test';

test('sign-in page renders without browser exceptions', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Cross-channel ads dashboard' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in' }).last()).toBeVisible();
  expect(errors).toEqual([]);
});

test('dashboard redirects anonymous visitors to sign-in', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/$/);
});

test('demo overview shows sample data and filters campaigns', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/demo?days=30');
  await expect(page.getByText('Sample data.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Key figures' }).getByText('ROAS')).toBeVisible();
  const store = page.getByRole('region', { name: 'What the store recorded' });
  await expect(store.getByText('MER', { exact: true })).toBeVisible();
  await expect(store.getByText(/report .* the revenue the store actually took/)).toBeVisible();
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(8);
  await page.getByRole('button', { name: 'Meta Ads' }).click();
  await expect(rows).toHaveCount(4);
  await page.getByLabel('Search campaigns').fill('retarget');
  await expect(rows).toHaveCount(1);
  await page.getByRole('link', { name: '7d' }).click();
  await expect(page).toHaveURL(/days=7/);
  expect(errors).toEqual([]);
});

test('overview redirects anonymous visitors to sign-in', async ({ page }) => {
  await page.goto('/overview');
  await expect(page).toHaveURL(/\/$/);
});

test('demo diagnosis lists findings with evidence and actions', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/demo');
  await page.getByRole('link', { name: /All \d+ findings/ }).click();
  await expect(page).toHaveURL(/\/demo\/diagnosis$/);
  const findings = page.locator('.finding');
  await expect(findings.first()).toBeVisible();
  await expect(page.getByText('UGC creative test · Q4').first()).toBeVisible();
  await expect(page.getByText('Possibly held back by its budget')).toBeVisible();
  await expect(findings.first().getByText('Suggested action.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('demo planner recommends a split with a range', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/demo/planner');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/A better split for next week|No move recommended this week/);
  await expect(page.getByText(/5th–95th percentile|the range runs from/)).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(6);
  await expect(page.getByText(/no revenue \(lead generation\), kept as is/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('planner redirects anonymous visitors', async ({ page }) => {
  await page.goto('/planner');
  await expect(page).toHaveURL(/\/$/);
});
