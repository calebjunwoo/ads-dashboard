import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { demoOutcomes, demoReportedRows, demoSnapshots } from '../../lib/demo-core.mjs';
import { recordRun, saveMetrics } from '../../lib/metrics-store.mjs';
import { todayIn } from '../../lib/sync-core.mjs';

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

test('from synced data to an approved budget change, for a business that sells through leads', async ({ page }) => {
  // What a few weeks of daily syncs would have stored, then everything else through the app itself.
  const pool = new pg.Pool({ connectionString: process.env.E2E_DATABASE_URL, max: 2 });
  // The sample for a fixed date, moved so that it ends today; the server reads the real clock.
  const asOf = '2026-12-23', today = todayIn('UTC'), offset = Date.parse(today) - Date.parse(asOf);
  const move = (d: string) => new Date(Date.parse(d) + offset).toISOString().slice(0, 10);
  const { rows: [{ id }] } = await pool.query('SELECT id FROM "user" WHERE email = $1', [owner.email]);
  for (const provider of ['google', 'meta'] as const) {
    await pool.query("INSERT INTO ad_accounts (user_id, provider, account_id, name, currency) VALUES ($1, $2, $3, 'Sample', 'GBP') ON CONFLICT DO NOTHING", [id, provider, `demo-${provider}`]);
    await recordRun(pool, { userId: id, provider, accountId: `demo-${provider}`, status: 'ok', startDate: today, endDate: today, rows: 1, error: null });
  }
  await saveMetrics(pool, demoReportedRows('saas', asOf).map(r => ({ ...r, date: move(r.date) })));
  for (const s of demoSnapshots('saas', asOf)) await pool.query('INSERT INTO conversion_snapshots (provider, account_id, date, observed_on, conversions, revenue) VALUES ($1, $2, $3, $4, $5, $6)', [s.provider, s.accountId, move(s.date), move(s.observedOn), s.conversions, s.revenue]);
  await pool.end();

  await page.goto('/');
  await page.getByLabel(/email/i).fill(owner.email);
  await page.getByLabel(/password/i).fill(owner.password);
  await page.locator('form').getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/overview$/);
  expect((await page.request.put('/api/settings', { data: { currency: 'GBP', timeZone: 'UTC' } })).ok()).toBeTruthy();

  // Without a business type the planner has nothing to value leads by, and Economics asks for it.
  await page.goto('/economics');
  await expect(page.getByRole('heading', { name: 'What does a sale earn you?' })).toBeVisible();
  await page.goto('/dashboard');
  await page.getByLabel('Business type').selectOption('b2b');
  await page.getByLabel('Gross margin, %').fill('82');
  await page.getByLabel(/Monthly revenue per customer/).fill('420');
  await page.getByLabel('Customers lost each month, %').fill('1.5');
  await page.getByLabel('Days until a lead becomes a customer').fill('60');
  const panel = page.locator('#economics');
  await panel.getByRole('button', { name: 'Save' }).click();
  await expect(panel.getByText('Nothing uploaded yet.')).toBeVisible();

  const csv = ['Created,Campaign,Contact,Leads,Qualified,Customers', ...demoOutcomes('saas', asOf).map(o => `${move(o.date)},${o.campaign},someone@example.com,${o.conversions},${o.qualified},${o.customers}`), 'yesterday,Brand Search,x,1,0,0'].join('\n');
  await panel.locator('input[type=file]').setInputFiles({ name: 'leads.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(panel.getByRole('status')).toContainText(/Skipped 1 line.*Columns not stored: Contact/);

  await page.goto('/overview');
  await expect(page.getByLabel('Key figures').getByText('Cost per lead')).toBeVisible();
  await expect(page.getByText(/judging by how earlier days filled in/)).toBeVisible();
  await page.goto('/economics');
  await expect(page.getByText(/brings the cheapest leads/)).toBeVisible();

  await page.goto('/diagnosis');
  const quality = page.locator('.finding').filter({ hasText: 'Cheap leads that rarely become customers' });
  await expect(quality).toContainText('Payroll guide');
  await quality.getByRole('link', { name: 'Plan a 30% cut' }).click();
  await expect(page.getByText(/From the diagnosis: Lead form/)).toBeVisible();
  await page.getByRole('button', { name: 'Save as proposed changes' }).click();
  await expect(page.getByText(/Saved \d+ proposed change/)).toBeVisible();
  const change = page.locator('tr').filter({ hasText: 'proposed' }).filter({ hasText: 'Payroll guide' });
  await change.getByRole('button', { name: 'Approve' }).click();
  await expect(page.locator('tr').filter({ hasText: 'approved' }).filter({ hasText: 'Payroll guide' })).toBeVisible();

  // Amounts are checked on the server, whatever the browser sends.
  expect((await page.request.post('/api/changes', { data: { amounts: { 'meta:demo-meta:t1': 1e6 } } })).status()).toBe(400);
  expect((await page.request.post('/api/changes', { data: { amounts: { 'meta:other:1': 5 } } })).status()).toBe(400);
});

test('ideas: payments from a CSV and a total read off Ads Manager reach the page', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel(/email/i).fill(owner.email);
  await page.getByLabel(/password/i).fill(owner.password);
  await page.locator('form').getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await page.goto('/ideas');
  await expect(page.getByText(/No payments yet/)).toBeVisible();
  const ago = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const csv = `date,customer,amount,idea_id\n${ago(100)},jane@example.com,420,PY004\n${ago(70)},jane@example.com,420,PY004\nsoon,x,1,PY004`;
  const tools = page.locator('#idea-tools');
  await tools.locator('input[type=file]').setInputFiles({ name: 'payments.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(tools.getByRole('status')).toContainText('Read 2 payments, 2 with an idea. Skipped 1, first line 4');
  await tools.getByLabel('ID', { exact: true }).fill('py004');
  await tools.getByLabel(/What it says/).fill('Payroll done by Tuesday');
  await tools.getByRole('button', { name: 'Save' }).first().click();
  await expect(page.getByRole('row', { name: /PY004 Payroll done by Tuesday/ })).toBeVisible();
  await tools.getByLabel(/^Total,/).fill('1,000');
  await tools.getByRole('button', { name: 'Save' }).last().click();
  await expect(page.getByRole('region', { name: /Does it add up/ })).toContainText('£1,000.00');
  expect((await page.request.put('/api/control-totals', { data: { month: '2026-13', kind: 'meta', accountId: 'x', amount: 1 } })).status()).toBe(400);
});

test('a viewer cannot upload results or change what a sale earns', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel(/email/i).fill(viewer.email);
  await page.getByLabel(/password/i).fill(viewer.password);
  await page.locator('form').getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/overview$/);
  expect((await page.request.post('/api/outcomes', { data: 'date,campaign,customers\n2026-12-01,A,1', headers: { 'Content-Type': 'text/csv' } })).status()).toBe(403);
  for (const [method, path] of [['post', '/api/payments'], ['post', '/api/ideas'], ['put', '/api/control-totals']] as const) expect((await page.request[method](path, { data: {} })).status(), path).toBe(403);
  expect((await page.request.put('/api/economics', { data: { model: 'store', grossMargin: 50 } })).status()).toBe(403);
  expect((await page.request.post('/api/changes', { data: {} })).status()).toBe(403);
});
