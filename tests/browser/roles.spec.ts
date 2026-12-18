import { expect, test, type Page } from '@playwright/test';

// Runs only against a real, freshly migrated database (CI sets E2E_DATABASE_URL).
test.skip(!process.env.E2E_DATABASE_URL, 'needs E2E_DATABASE_URL');
test.describe.configure({ mode: 'serial' });
test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop', 'one viewport is enough'));

const stamp = Date.now();
const owner = { email: `owner-${stamp}@example.com`, password: 'correct-horse-battery' };
const viewer = { email: `viewer-${stamp}@example.com`, password: 'correct-horse-battery' };
const stranger = { email: `stranger-${stamp}@example.com`, password: 'correct-horse-battery' };

async function signUp(page: Page, user: { email: string; password: string }, path = '/') {
  await page.goto(path);
  await page.getByRole('button', { name: /create account|sign up/i }).first().click();
  await page.getByLabel(/email/i).fill(user.email);
  await page.getByLabel(/password/i).fill(user.password);
  const name = page.getByLabel(/name/i);
  if (await name.count()) await name.fill(user.email.split('@')[0]);
  await page.locator('form').getByRole('button', { name: /create account|sign up/i }).click();
}

let inviteLink = '';

test('the first person becomes the owner', async ({ page }) => {
  await signUp(page, owner);
  await expect(page).toHaveURL(/\/overview$/);
  await expect(page.getByRole('heading', { name: 'Finish setup' })).toBeVisible();
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'People' })).toBeVisible();
  const response = await page.request.post('/api/members', { data: { email: viewer.email, role: 'viewer' } });
  expect(response.ok()).toBeTruthy();
  inviteLink = (await response.json()).link;
  expect(inviteLink).toContain('/invite?token=');
});

test('anyone else who signs up is turned away', async ({ page }) => {
  await signUp(page, stranger);
  await expect(page).toHaveURL(/\/no-access$/);
  expect((await page.request.get('/api/changes')).status()).toBe(403);
  // and cannot use an invite sent to someone else
  await page.goto(new URL(inviteLink).pathname + new URL(inviteLink).search);
  await expect(page.getByText(/different email address/)).toBeVisible();
});

test('the invited viewer gets in, read-only', async ({ page }) => {
  const path = new URL(inviteLink).pathname + new URL(inviteLink).search;
  await signUp(page, viewer, path);
  await expect(page).toHaveURL(/\/overview$/);
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/overview$/);
  expect((await page.request.put('/api/settings', { data: { currency: 'USD', timeZone: 'UTC' } })).status()).toBe(403);
  expect((await page.request.post('/api/members', { data: { email: 'x@y.z', role: 'editor' } })).status()).toBe(403);
  await page.goto(path);
  await expect(page.getByText(/already been used/)).toBeVisible();
});
