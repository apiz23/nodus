#!/usr/bin/env node
/**
 * Captures README screenshots from a running local Nodus workspace.
 *
 * Usage: node scripts/readme-screenshots.mjs http://127.0.0.1:PORT
 * Writes: docs/assets/screens/*.png
 *
 * The script expects a disposable demo vault (not personal notes) because QA
 * setup and capture interactions create files in the target workspace.
 */
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const origin = (process.argv[2] ?? 'http://127.0.0.1:5173').replace(/\/$/, '');
const outDir = resolve('docs/assets/screens');
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });

async function shot(name, options = {}) {
  const target = options.page ?? page;
  await target.waitForTimeout(options.settle ?? 500);
  await target.screenshot({ path: resolve(outDir, `${name}.png`), fullPage: options.fullPage === true });
  console.log(`captured ${name}`);
}

async function clickText(text) {
  await page.getByText(text, { exact: false }).first().click();
}

async function dismissOnboarding() {
  await page.goto(`${origin}/app`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const dismiss = page.getByRole('button', { name: 'Dismiss getting started guide' });
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  await page.waitForTimeout(400);
}

async function select(selectId, option) {
  await page.locator(`#${selectId}`).click();
  await page.getByRole('option', { name: option }).click();
}

async function createQaRow(buttonLabel, title, area, selectId, option) {
  await page.getByRole('button', { name: buttonLabel }).click();
  await page.waitForTimeout(350);
  await page.locator('#qa-title').fill(title);
  await page.locator('#qa-area').fill(area);
  if (selectId && option) await select(selectId, option);
  await page.getByRole('button', { name: buttonLabel === 'New test case' ? 'Create test case' : 'Create bug' }).click();
  await page.waitForTimeout(1200);
}

await dismissOnboarding();
await shot('today');

await clickText('Journal');
await shot('journal');

await clickText('QA');
await shot('qa-setup');

const setup = page.getByRole('button', { name: 'Set up QA workspace' });
if (await setup.isVisible().catch(() => false)) {
  await setup.click();
  await page.waitForTimeout(3000);
}

await createQaRow('New test case', 'Login accepts valid credentials', 'Auth', 'qa-priority', 'High');
await createQaRow('New test case', 'Login rejects invalid password', 'Auth', 'qa-priority', 'High');
await createQaRow('New test case', 'Vault sync respects 1,000-file pagination', 'Sync', 'qa-priority', 'Medium');
await createQaRow('New bug', 'Settings shows stale MCP path after vault switch', 'Settings', 'qa-severity', 'Medium');
await shot('qa');

await clickText('Databases');
await page.waitForTimeout(1000);
const openDatabase = page.getByRole('button', { name: 'Open database' }).first();
if (await openDatabase.isVisible().catch(() => false)) await openDatabase.click();
await page.waitForTimeout(700);
await clickText('Board by status');
await shot('database-board');

await clickText('Settings');
await page.waitForTimeout(1200);
await page.locator('#settings-agents').scrollIntoViewIfNeeded();
await shot('agents');

const capturePage = await browser.newPage({ viewport: { width: 900, height: 420 }, deviceScaleFactor: 1.5 });
await capturePage.goto(`${origin}/capture`, { waitUntil: 'domcontentloaded' });
await capturePage.waitForTimeout(800);
await capturePage.locator('textarea[aria-label="Quick capture text"]').fill('Remember to check the MCP read-only toggle');
await shot('quick-capture', { page: capturePage });
await capturePage.close();

await browser.close();
console.log(`Screenshots written to ${outDir}`);
