import { test, expect } from '@playwright/test';

test('sign-in page renders without browser exceptions', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Ads dashboard' })).toBeVisible();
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
  await expect(page.getByLabel('Key figures').getByText('ROAS', { exact: true })).toBeVisible();
  const store = page.getByRole('region', { name: 'What the store recorded' });
  await expect(store.getByText(/^MER/)).toBeVisible();
  await expect(store.getByText(/report .* the revenue the store took/)).toBeVisible();
  const bridge = page.getByRole('region', { name: /Why ROAS moved/ });
  await expect(bridge.getByText(/^ROAS went from/)).toBeVisible();
  await expect(bridge.getByRole('listitem')).toHaveCount(4);
  await expect(bridge.getByRole('listitem').first()).toContainText('Budget moved between campaigns');
  await expect(bridge.getByRole('listitem').filter({ hasText: 'Conversion rate' })).toBeVisible();
  const funnel = page.getByRole('region', { name: 'Impressions to conversions' });
  await expect(funnel.getByRole('rowheader', { name: 'Clicks' })).toBeVisible();
  const platforms = page.getByRole('region', { name: 'By platform' });
  await expect(platforms.getByRole('columnheader', { name: 'Share of spend' })).toBeVisible();
  await expect(platforms.locator('tbody tr')).toHaveCount(2);
  const rows = page.getByRole('region', { name: /^Campaigns/ }).locator('tbody tr');
  await expect(rows).toHaveCount(8);
  await expect(rows.filter({ hasText: 'Wholesale enquiries' })).not.toContainText('0.00×');
  await page.getByRole('button', { name: 'Meta Ads' }).click();
  await expect(rows).toHaveCount(4);
  await page.getByLabel('Search campaigns').fill('retarget');
  await expect(rows).toHaveCount(1);
  await page.getByRole('link', { name: '7 days' }).click();
  await expect(page).toHaveURL(/days=7/);
  expect(errors).toEqual([]);
});

test('overview redirects anonymous visitors to sign-in', async ({ page }) => {
  await page.goto('/overview');
  await expect(page).toHaveURL(/\/$/);
});

test('demo diagnosis lists findings, says what is too early to tell, and leads to a plan', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/demo?b=app');
  await page.getByRole('link', { name: /See all \d+ findings|Open the diagnosis/ }).click();
  await expect(page).toHaveURL(/\/demo\/diagnosis\?b=app$/);
  const quality = page.locator('.finding').filter({ hasText: 'Cheap trials that rarely become customers' });
  await expect(quality).toContainText('Short-form video');
  await expect(quality.getByText('What to do.')).toBeVisible();
  const dearer = page.locator('.finding').filter({ hasText: 'Creator ads' });
  await expect(dearer).toContainText('Main cause: a lower conversion rate');
  await expect(page.locator('.findings')).not.toContainText('ROAS');
  await expect(page.getByRole('region', { name: /Too early to tell/ })).toBeVisible();
  await expect(page.getByRole('region', { name: /How fast conversions arrive/ }).locator('tbody tr')).toHaveCount(2);
  await quality.getByRole('link', { name: 'Plan a 30% cut' }).click();
  await expect(page.getByText(/From the diagnosis: Short-form video/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('demo economics follows each kind of business to the money', async ({ page }) => {
  await page.goto('/demo/economics');
  await expect(page.getByLabel('Key figures').getByText('MER to break even')).toBeVisible();
  await expect(page.getByRole('region', { name: /Which campaigns pay/ })).toContainText('Loses money');
  await page.getByRole('link', { name: 'B2B SaaS' }).click();
  await expect(page.getByText(/brings the cheapest leads/)).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Cost per qualified' })).toBeVisible();
  await page.getByRole('link', { name: 'B2C subscription app' }).click();
  await expect(page.getByRole('region', { name: /From trial to customer/ })).toContainText('Above target');
});

test('demo ideas ranks ideas by payback, shows what does not add up, and where the trail breaks', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/demo/ideas');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('RS014 earns back the most');
  const table = page.getByRole('region', { name: /60-day payback by idea/ });
  await expect(table.getByRole('row', { name: /RS014/ })).toContainText('Money back');
  await expect(table.getByRole('row', { name: /RS021/ })).toContainText('Not earned back');
  await expect(table.getByRole('row', { name: /RS017/ })).toContainText('Fix its links first');
  await expect(table.getByRole('row', { name: /RS023/ })).toContainText('Too early');
  await expect(table.getByRole('row', { name: /^Unknown/ })).toBeVisible();
  const checks = page.getByRole('region', { name: /Does it add up/ });
  await expect(checks.getByRole('row', { name: /Sep 2026, Meta Ads/ })).toContainText('\u22123.3%');
  await expect(checks.getByRole('columnheader', { name: 'Shopify' })).toBeVisible();
  await expect(page.getByRole('region', { name: /Where the trail breaks/ })).toContainText('carry different IDs');
  await page.getByRole('link', { name: 'B2B SaaS' }).click();
  await expect(page.getByText(/Nobody pays back a subscription in 60 days/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('no page scrolls sideways and every menu entry can be reached', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 700 }); // the narrowest common phones
  for (const b of ['store', 'app', 'saas']) for (const path of ['', '/diagnosis', '/economics', '/ideas', '/planner']) {
    await page.goto(`/demo${path}?b=${b}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${path} ${b}`).toBeLessThanOrEqual(0);
    await expect(page.getByRole('link', { name: 'Planner' })).toBeInViewport({ ratio: 0.9 });
  }
});

test('demo planner recommends a split with a range', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/demo/planner');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/A better split for next week|No move recommended this week/);
  await expect(page.getByText(/5th to 95th percentile|the range runs from/)).toBeVisible();
  await expect(page.locator('.split-table tbody tr')).toHaveCount(7);
  await expect(page.getByText(/no revenue \(lead generation\), kept as is/)).toBeVisible();
  // Typing a budget updates the expected result; going back to today clears it.
  const result = page.locator('.split-result');
  await page.getByRole('button', { name: 'As it is now' }).click();
  await expect(result).toContainText('none');
  const budget = page.getByLabel('Daily budget for Retargeting · 30-day visitors');
  await budget.fill('0');
  await expect(result.locator('strong').first()).toHaveClass('loss');
  await expect(result).toContainText('on now');
  const box = await budget.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(errors).toEqual([]);
});

test('planner redirects anonymous visitors', async ({ page }) => {
  await page.goto('/planner');
  await expect(page).toHaveURL(/\/$/);
});
