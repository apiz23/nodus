import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, realpath, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DB = '33333333-3333-4333-8333-333333333333';
const STATUS = '44444444-4444-4444-8444-444444444444';
const DATE = '55555555-5555-4555-8555-555555555555';
const NUMBER = '77777777-7777-4777-8777-777777777777';
const READY = '66666666-6666-4666-8666-666666666666';
const DONE = '88888888-8888-4888-8888-888888888888';
const SECOND_DB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
if (Number(process.versions.node.split('.')[0]) < 24) throw new Error('Node 24+ is required');

const temporary = await mkdtemp(join(tmpdir(), 'nodus-database-views-'));
let child, browser, context;
let closed;
try {
  const vault = join(temporary, 'vault');
  await mkdir(vault);
  const reservation = createServer();
  await new Promise((resolveListen, reject) => { reservation.once('error', reject); reservation.listen(0, '127.0.0.1', resolveListen); });
  const port = reservation.address().port;
  await new Promise((resolveClose) => reservation.close(resolveClose));
  const base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--config', 'ui/vite.config.ts', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root, env: { ...process.env, NODUS_VAULT: vault, NODUS_PREFERENCES_PATH: join(temporary, 'app-config', 'preferences.json'), NODUS_ALLOWED_ORIGINS: base, NODUS_NO_AUTO_SEED: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  closed = new Promise((resolveClose) => child.once('close', resolveClose));
  let logs = '';
  await new Promise((ready, reject) => {
    const timer = setTimeout(() => reject(new Error(`Dedicated Vite startup timed out: ${logs}`)), 30_000);
    const finish = (error) => { clearTimeout(timer); if (error) reject(error); else ready(); };
    child.stdout.on('data', (data) => {
      logs = `${logs}${data}`.slice(-6000);
      // Vite colorizes its ready URL even when stdout is piped.
      if (logs.replace(/\x1b\[[0-9;]*m/g, '').includes(`${base}/`)) finish();
    });
    child.stderr.on('data', (data) => { logs = `${logs}${data}`.slice(-6000); });
    child.once('error', finish);
    child.once('exit', (code) => finish(new Error(`Dedicated Vite exited: ${code}. ${logs}`)));
  });
  async function request(path, method = 'GET', body) {
    const response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await response.json();
    assert(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
    return data;
  }
  const status = await request('/api/status');
  assert.equal(status.vault.path, await realpath(vault), 'Dedicated child is using the wrong vault');
  assert.equal(status.counts.notes, 0);
  await request('/api/databases', 'POST', { database: { id: DB, name: 'View tests', properties: [
    { id: STATUS, name: 'Status', type: 'select', options: [{ id: READY, name: 'Ready' }, { id: DONE, name: 'Done' }] },
    { id: DATE, name: 'Due', type: 'date' }, { id: NUMBER, name: 'Estimate', type: 'number' },
  ] } });
  await request('/api/databases', 'POST', { database: { id: SECOND_DB, name: 'Z other database', properties: [] } });
  async function fixture(title, values) {
    let { note } = await request('/api/notes', 'POST', { title });
    for (const [propertyId, value] of values) {
      const result = await request(`/api/notes/${note.id}/properties`, 'PUT', { databaseId: DB, propertyId, value, baseHash: note.contentHash, confirmCreate: true });
      note = { ...note, contentHash: result.contentHash };
    }
    return note;
  }
  const alpha = await fixture('Alpha card', [[STATUS, READY], [DATE, '2026-10-28'], [NUMBER, 3]]);
  const beta = await fixture('Beta card', [[NUMBER, 2]]);
  await Promise.all(['Overflow A', 'Overflow B', 'Overflow C'].map((title) => fixture(title, [[DATE, '2026-10-28']])));
  const calendarTasks = await request('/api/notes', 'POST', { title: 'Calendar tasks', body: '- [ ] Plan deployment [scheduled:2026-10-28] [due:2026-11-30]\n- [x] Completed deployment [scheduled:2026-10-28]\n- [ ] Invalid duplicate [scheduled:2026-10-28] [scheduled:2026-10-29]\n' });
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext();
  const page = await context.newPage();
  const errors = [], failures = [], expectedFailures = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !/(404 \(Not Found\)|409 \(Conflict\)|422 \(Unprocessable Entity\)|500 \(Internal Server Error\))/.test(message.text())) errors.push(message.text()); });
  page.on('response', (response) => { if (new URL(response.url()).pathname.startsWith('/api/') && response.status() >= 400) failures.push([response.request().method(), new URL(response.url()).pathname, response.status()]); });
  let releaseTasks;
  const tasksGate = new Promise((resolveGate) => { releaseTasks = resolveGate; });
  let failTasks = true;
  await page.route('**/api/tasks', async (route) => {
    if (!failTasks) return route.continue();
    await tasksGate;
    expectedFailures.push(['GET', '/api/tasks', 500]);
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'TEST_FAILURE', message: 'Injected task loading failure' } }) });
  });
  await page.goto(`${base}/app`);
  await page.getByRole('heading', { name: 'Getting started', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Got it', exact: true }).click();
  await page.getByRole('button', { name: 'Databases', exact: true }).click();
  await page.getByRole('heading', { name: 'View tests', exact: true }).waitFor();

  // Formula editing uses the existing schema flow, stable property UUID
  // completions, derived preview, draft-safe cancel behavior, and a narrow layout.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Edit schema', exact: true }).click();
  const schemaDialog = page.getByRole('dialog', { name: 'Edit database schema' });
  await schemaDialog.getByRole('button', { name: 'Add property', exact: true }).click();
  await schemaDialog.getByLabel('Property 4 name', { exact: true }).fill('Double estimate');
  await schemaDialog.getByLabel('Property 4 type', { exact: true }).click();
  await page.getByRole('option', { name: 'Formula', exact: true }).click();
  await schemaDialog.getByRole('button', { name: 'Configure formula', exact: true }).click();
  const formulaEditor = page.getByRole('region', { name: 'Formula editor for Double estimate' });
  const formulaInput = formulaEditor.getByRole('textbox', { name: 'Formula for Double estimate' });
  await formulaInput.fill('@{est');
  const estimateSuggestion = page.getByRole('option').filter({ hasText: 'Estimate' });
  await estimateSuggestion.first().waitFor();
  await formulaInput.press('Enter');
  assert.equal((await formulaInput.textContent()).trim(), `@{${NUMBER}}`);
  await formulaInput.press('End');
  await formulaInput.pressSequentially(' * 2');
  await formulaEditor.getByText(/Formula is valid\./).waitFor();
  await formulaEditor.getByText('6', { exact: true }).waitFor();
  await formulaEditor.getByRole('button', { name: 'Apply formula', exact: true }).click();

  // A later invalid edit can be canceled without replacing the valid draft.
  await schemaDialog.getByRole('button', { name: 'Edit formula', exact: true }).click();
  const formulaEdit = page.getByRole('region', { name: 'Formula editor for Double estimate' });
  const formulaDraft = formulaEdit.getByRole('textbox', { name: 'Formula for Double estimate' });
  await formulaDraft.fill('1 +');
  await formulaEdit.getByRole('button', { name: 'Cancel formula edit', exact: true }).click();
  await schemaDialog.getByText(new RegExp(`@\\{${NUMBER}\\} \\* 2`)).waitFor();
  const schemaSaved = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/databases/${DB}` && response.request().method() === 'PUT');
  await schemaDialog.getByRole('button', { name: 'Save schema', exact: true }).click();
  assert.equal((await schemaSaved).status(), 200);
  await schemaDialog.waitFor({ state: 'hidden' });
  const formulaSchema = await request('/api/databases');
  const formulaProperty = formulaSchema.databases.find((database) => database.id === DB).properties.find((property) => property.name === 'Double estimate');
  assert.equal(formulaProperty.type, 'formula');
  assert.equal(formulaProperty.formula.expression, `@{${NUMBER}} * 2`);
  const alphaRow = (await request(`/api/notes/${alpha.id}/properties`)).rows[0];
  assert.equal(alphaRow.values[NUMBER], 3, 'Formula integration changed the source value');
  assert.equal(alphaRow.values[formulaProperty.id], 6, 'Formula was not projected as a derived value');
  await page.getByRole('button', { name: /^Columns,/ }).click();
  const formulaColumns = page.getByRole('group', { name: 'Visible columns' });
  assert.equal(await formulaColumns.getByRole('checkbox', { name: /Double estimate/ }).isChecked(), true);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => {
    const labels = [...document.querySelectorAll('[data-column-label]')];
    return labels.some((label) => label.textContent === 'Double estimate') &&
      labels.every((label) => getComputedStyle(label).whiteSpace === 'nowrap' && label.scrollWidth <= label.clientWidth + 1);
  });
  const renderedFormulaTable = await page.getByRole('region', { name: 'Database table records' }).innerText();
  assert.match(renderedFormulaTable, /Double estimate/);
  assert.match(renderedFormulaTable, /Alpha card[\s\S]*\b6\b/);

  // Runtime errors stay distinct from null and expose a compact accessible
  // diagnostic instead of breaking the table row.
  await page.getByRole('button', { name: 'Edit schema', exact: true }).click();
  const errorSchemaDialog = page.getByRole('dialog', { name: 'Edit database schema' });
  await errorSchemaDialog.getByRole('button', { name: 'Add property', exact: true }).click();
  await errorSchemaDialog.getByLabel('Property 5 name', { exact: true }).fill('Division diagnostic');
  await errorSchemaDialog.getByLabel('Property 5 type', { exact: true }).click();
  await page.getByRole('option', { name: 'Formula', exact: true }).click();
  await errorSchemaDialog.getByRole('button', { name: 'Configure formula', exact: true }).click();
  const errorFormulaEditor = page.getByRole('region', { name: 'Formula editor for Division diagnostic' });
  await errorFormulaEditor.getByRole('textbox', { name: 'Formula for Division diagnostic' }).fill(`1 / (@{${NUMBER}} - 3)`);
  await errorFormulaEditor.getByText(/Formula is valid\./).waitFor();
  await errorFormulaEditor.getByRole('button', { name: 'Apply formula', exact: true }).click();
  const errorSchemaSaved = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/databases/${DB}` && response.request().method() === 'PUT');
  await errorSchemaDialog.getByRole('button', { name: 'Save schema', exact: true }).click();
  const errorSchemaResponse = await errorSchemaSaved;
  assert.equal(errorSchemaResponse.status(), 200, JSON.stringify(await errorSchemaResponse.json()));
  await errorSchemaDialog.waitFor({ state: 'hidden' });
  const updatedDatabases = await request('/api/databases');
  const errorProperty = updatedDatabases.databases.find((database) => database.id === DB).properties.find((property) => property.name === 'Division diagnostic');
  const diagnosticProjection = await request(`/api/notes/${alpha.id}/properties`);
  const diagnosticRow = diagnosticProjection.rows[0];
  assert.equal(diagnosticRow.values[errorProperty.id], null);
  assert.equal(diagnosticProjection.issues.find((issue) => issue.propertyId === errorProperty.id).formulaErrorCode, 'DIVISION_BY_ZERO');
  const errorControl = page.getByRole('button', { name: 'Show formula error for Division diagnostic on Alpha card', exact: true });
  await errorControl.waitFor();
  await errorControl.click();
  await page.getByRole('status').filter({ hasText: 'DIVISION_BY_ZERO' }).waitFor();
  await page.getByRole('status').filter({ hasText: 'Division by zero' }).waitFor();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 900 });

  const controls = page.getByRole('region', { name: 'Saved database views' });
  const selector = controls.getByLabel('View', { exact: true });
  async function createView(name, type) {
    await controls.getByRole('button', { name: 'New view', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Create saved view' });
    await dialog.getByLabel('View name', { exact: true }).fill(name);
    await dialog.getByRole('combobox', { name: 'View type', exact: true }).click();
    await page.getByRole('option', { name: type === 'table' ? 'Table' : type === 'list' ? 'List' : type === 'gallery' ? 'Gallery' : type === 'kanban' ? 'Kanban (Select property)' : 'Calendar (Date property)', exact: true }).click();
    const saved = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/databases/${DB}/views` && response.request().method() === 'POST');
    await dialog.getByRole('button', { name: 'Create view', exact: true }).click();
    const response = await saved;
    assert.equal(response.status(), 201);
    await dialog.waitFor({ state: 'hidden' });
    return (await response.json()).view.view.id;
  }
  const tableId = await createView('My table', 'table');
  await page.waitForFunction(() => {
    const save = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Save view');
    return save instanceof HTMLButtonElement && save.disabled;
  });
  const visibleColumnIds = async () => page.getByRole('group', { name: 'Visible columns' }).getByRole('checkbox').evaluateAll((items) => items.filter((item) => item.getAttribute('aria-checked') === 'true').map((item) => item.id.replace('column-', '')));
  await page.getByRole('button', { name: /^Columns,/ }).click();
  const tableColumns = page.getByRole('group', { name: 'Visible columns' });
  const schemaColumnOrder = await tableColumns.getByRole('checkbox').evaluateAll((items) => items.map((item) => item.id));
  await page.getByRole('button', { name: 'Move Status down', exact: true }).focus();
  await page.keyboard.press('Enter');
  assert.notDeepEqual(await tableColumns.getByRole('checkbox').evaluateAll((items) => items.map((item) => item.id)), schemaColumnOrder);
  await controls.getByText('View settings have unsaved changes.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Reset order', exact: true }).click();
  assert.deepEqual(await tableColumns.getByRole('checkbox').evaluateAll((items) => items.map((item) => item.id)), schemaColumnOrder);
  await page.getByRole('button', { name: 'Move Status down', exact: true }).press('Enter');
  await tableColumns.getByRole('checkbox', { name: /Estimate/ }).uncheck();
  assert.equal(await page.getByRole('button', { name: 'Move Estimate down', exact: true }).isDisabled(), true, 'Hidden columns cannot be moved');
  await page.getByRole('button', { name: 'Reset order', exact: true }).click();
  assert.equal(await tableColumns.getByRole('checkbox', { name: /Estimate/ }).isChecked(), false, 'Reset order changed visibility');
  assert.deepEqual(await tableColumns.getByRole('checkbox').evaluateAll((items) => items.map((item) => item.id)), schemaColumnOrder);
  await page.getByRole('button', { name: 'Move Status down', exact: true }).press('Enter');
  const expectedTableColumnOrder = await visibleColumnIds();
  await page.keyboard.press('Escape');
  const tableHeaderNames = await page.locator('thead th').allInnerTexts();
  assert(tableHeaderNames.indexOf('Due') < tableHeaderNames.indexOf('Status'), 'Table did not render the moved column order');
  assert.equal(tableHeaderNames.includes('Estimate'), false, 'Hidden column remained rendered');
  await page.getByRole('button', { name: 'Sort descending', exact: true }).click();
  await page.getByRole('button', { name: /^Filter rows/ }).click();
  await page.getByRole('button', { name: 'Add filter', exact: true }).click();
  await page.getByRole('combobox', { name: 'Filter 1 property', exact: true }).click();
  await page.getByRole('option', { name: 'Status', exact: true }).click();
  await page.getByRole('combobox', { name: 'Filter 1 operator', exact: true }).click();
  await page.getByRole('option', { name: 'is', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('combobox', { name: 'Group rows by', exact: true }).click();
  await page.getByRole('option', { name: 'Status', exact: true }).click();
  const readyTableGroup = page.getByRole('button', { name: 'Ready', exact: true });
  await readyTableGroup.waitFor();
  assert.equal(await readyTableGroup.getAttribute('aria-expanded'), 'true');
  await readyTableGroup.press('Enter');
  assert.equal(await readyTableGroup.getAttribute('aria-expanded'), 'false');
  await readyTableGroup.press('Enter');
  const statusResize = page.getByRole('separator', { name: 'Resize Status column', exact: true });
  const statusHeader = page.getByRole('columnheader', { name: 'Status', exact: true });
  const initialStatusWidth = (await statusHeader.boundingBox()).width;
  await statusResize.press('ArrowRight');
  const keyboardWidth = Math.round(initialStatusWidth) + 16;
  assert.equal(await statusResize.getAttribute('aria-valuenow'), String(keyboardWidth));
  assert.equal(Math.round((await statusHeader.boundingBox()).width), keyboardWidth);
  await statusResize.scrollIntoViewIfNeeded();
  const resizeBox = await statusResize.boundingBox();
  const pointerX = resizeBox.x + resizeBox.width / 2;
  const pointerY = resizeBox.y + resizeBox.height / 2;
  await page.mouse.move(pointerX, pointerY);
  await page.mouse.down();
  await page.mouse.move(pointerX + 40, pointerY, { steps: 4 });
  await page.mouse.up();
  const savedStatusWidth = keyboardWidth + 40;
  assert.equal(await statusResize.getAttribute('aria-valuenow'), String(savedStatusWidth));
  assert.equal(Math.round((await statusHeader.boundingBox()).width), savedStatusWidth);
  await page.getByRole('button', { name: /^Columns,/ }).click();
  const statusVisibility = tableColumns.getByRole('checkbox', { name: 'Status', exact: true });
  await statusVisibility.uncheck();
  assert.equal(await statusResize.count(), 0);
  await statusVisibility.check();
  await page.keyboard.press('Escape');
  assert.equal(Math.round((await statusHeader.boundingBox()).width), savedStatusWidth);
  const tableSaveRoute = `**/api/databases/${DB}/views/${tableId}`;
  let releaseTableSave, enterTableSave;
  const tableSaveGate = new Promise((resolveGate) => { releaseTableSave = resolveGate; });
  const tableSaveEntered = new Promise((resolveEntered) => { enterTableSave = resolveEntered; });
  await page.route(tableSaveRoute, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    enterTableSave();
    await tableSaveGate;
    await route.continue();
  });
  try {
    await controls.getByRole('button', { name: 'Save view', exact: true }).click();
    await tableSaveEntered;
    await page.getByRole('button', { name: /^Columns,/ }).click();
    assert.equal(await page.getByRole('button', { name: 'Move Status up', exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Reset order', exact: true }).isDisabled(), true);
    assert.equal(await tableColumns.getByRole('checkbox', { name: /Estimate/ }).isDisabled(), true);
    assert.deepEqual(await visibleColumnIds(), expectedTableColumnOrder);
    assert.equal(await statusResize.getAttribute('aria-disabled'), 'true');
    assert.equal(await page.getByRole('button', { name: 'Reset widths', exact: true }).isDisabled(), true);
    assert.equal(await tableColumns.getByRole('button', { name: /^Reset Status width from/ }).isDisabled(), true);
  } finally {
    releaseTableSave();
  }
  await controls.getByText('View saved to this vault.', { exact: true }).waitFor();
  await page.waitForFunction(() => {
    const move = document.querySelector('button[aria-label="Move Status up"]');
    return move instanceof HTMLButtonElement && !move.disabled;
  });
  await page.keyboard.press('Escape');
  await page.unroute(tableSaveRoute);
  await page.reload();
  await page.getByRole('button', { name: 'Databases', exact: true }).click();
  await page.getByRole('button', { name: 'Sort ascending', exact: true }).waitFor();
  assert.match(await selector.innerText(), /My table/);
  assert.equal(await page.getByRole('table').getByRole('button', { name: beta.title, exact: true }).count(), 0);
  assert.equal(await page.getByRole('columnheader', { name: 'Estimate', exact: true }).count(), 0);
  const reloadedTableHeaderNames = await page.locator('thead th').allInnerTexts();
  assert(reloadedTableHeaderNames.indexOf('Due') < reloadedTableHeaderNames.indexOf('Status'), 'Saved table did not restore column order');
  assert.equal(reloadedTableHeaderNames.includes('Estimate'), false, 'Saved hidden column remained rendered');
  const tableFile = JSON.parse(await readFile(join(vault, 'database-views', DB, `${tableId}.json`), 'utf8'));
  assert.deepEqual(tableFile.visiblePropertyIds, expectedTableColumnOrder, 'Saved table column order did not persist');
  assert.equal(tableFile.sort.direction, 'desc');
  assert.equal(tableFile.filters[0].value, READY);
  assert.equal(tableFile.settings.groupPropertyId, STATUS);
  assert.equal(tableFile.version, 4);
  assert.deepEqual(tableFile.settings.columnWidths, { [STATUS]: savedStatusWidth });
  const tablePath = join(vault, 'database-views', DB, `${tableId}.json`);
  const beforeInvalidWidth = await readFile(tablePath);
  const tableEndpoint = `/api/databases/${DB}/views/${tableId}`;
  const { views: savedViews } = await request(`/api/databases/${DB}/views`);
  const savedTable = savedViews.find(({ view }) => view.id === tableId);
  const invalidWidth = await fetch(`${base}${tableEndpoint}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseHash: savedTable.contentHash,
      view: { ...savedTable.view, settings: { ...savedTable.view.settings, columnWidths: { [STATUS]: -10 } } },
    }),
  });
  assert.equal(invalidWidth.status, 400);
  assert.equal((await invalidWidth.json()).error.code, 'INVALID_INPUT');
  assert.deepEqual(await readFile(tablePath), beforeInvalidWidth);
  assert.equal(Math.round((await statusHeader.boundingBox()).width), savedStatusWidth);
  assert.equal(await page.getByRole('button', { name: 'Ready', exact: true }).getAttribute('aria-expanded'), 'true');

  const listId = await createView('My list', 'list');
  const list = page.getByRole('region', { name: 'Database list view' });
  await list.getByRole('article', { name: alpha.title }).waitFor();
  await list.getByRole('button', { name: alpha.title, exact: true }).waitFor();
  await page.getByRole('combobox', { name: 'Group rows by', exact: true }).click();
  await page.getByRole('option', { name: 'Status', exact: true }).click();
  const readyListGroup = list.getByRole('button', { name: 'Ready', exact: true });
  await readyListGroup.waitFor();
  assert.equal(await readyListGroup.getAttribute('aria-expanded'), 'true');
  await readyListGroup.press('Enter');
  await list.getByRole('article', { name: alpha.title }).waitFor({ state: 'detached' });
  await readyListGroup.press('Enter');
  await list.getByRole('article', { name: alpha.title }).waitFor();
  await page.getByRole('button', { name: /^Columns,/ }).click();
  const listColumns = page.getByRole('group', { name: 'Visible columns' });
  await page.getByRole('button', { name: 'Move Due down', exact: true }).press('Enter');
  await listColumns.getByRole('checkbox', { name: /Estimate/ }).uncheck();
  const expectedListColumnOrder = await visibleColumnIds();
  await page.keyboard.press('Escape');
  await controls.getByRole('button', { name: 'Save view', exact: true }).click();
  await controls.getByText('View saved to this vault.', { exact: true }).waitFor();
  const listFile = JSON.parse(await readFile(join(vault, 'database-views', DB, `${listId}.json`), 'utf8'));
  assert.equal(listFile.version, 3);
  assert.equal(listFile.type, 'list');
  assert.equal(listFile.settings.columnWidths, undefined);
  assert.equal(await statusResize.count(), 0);
  assert.equal(listFile.settings.groupPropertyId, STATUS);
  assert.equal(listFile.visiblePropertyIds.includes(NUMBER), false);
  assert.deepEqual(listFile.visiblePropertyIds, expectedListColumnOrder, 'Saved list column order did not persist');

  const switchSavedView = async (name) => {
    await controls.getByRole('combobox', { name: 'View', exact: true }).click();
    await page.getByRole('option', { name: new RegExp(name) }).click();
    await page.waitForTimeout(200);
  };
  const otherTableId = await createView('Other table', 'table');
  const longHeader = page.getByRole('columnheader', { name: 'Double estimate', exact: true });
  const longLabel = longHeader.locator('[data-column-label]');
  const longResize = longHeader.getByRole('separator');
  await longResize.press('Home');
  assert.equal(Math.round((await longHeader.boundingBox()).width), 80);
  assert.deepEqual(await longLabel.evaluate((label) => ({
    clipped: label.scrollWidth > label.clientWidth,
    whiteSpace: getComputedStyle(label).whiteSpace,
    overflow: getComputedStyle(label).textOverflow,
    fullName: label.getAttribute('title'),
  })), { clipped: true, whiteSpace: 'nowrap', overflow: 'ellipsis', fullName: 'Double estimate' });
  await longResize.press('Delete');
  assert.equal(await longLabel.evaluate((label) => label.scrollWidth <= label.clientWidth + 1), true);
  await statusResize.press('End');
  assert.equal(Math.round((await statusHeader.boundingBox()).width), 640);
  await statusResize.press('Home');
  assert.equal(Math.round((await statusHeader.boundingBox()).width), 80);
  const dueResize = page.getByRole('separator', { name: 'Resize Due column', exact: true });
  await dueResize.press('Home');
  await dueResize.press('Delete');
  assert.doesNotMatch(await dueResize.getAttribute('aria-keyshortcuts') ?? '', /Delete/);
  assert.equal(Math.round((await statusHeader.boundingBox()).width), 80);
  await dueResize.press('Home');
  await dueResize.dblclick();
  assert.doesNotMatch(await dueResize.getAttribute('aria-keyshortcuts') ?? '', /Delete/);
  assert.equal(Math.round((await statusHeader.boundingBox()).width), 80);
  await dueResize.press('Home');
  await page.getByRole('button', { name: /^Columns,/ }).click();
  const dueVisibility = tableColumns.getByRole('checkbox', { name: 'Due', exact: true });
  await dueVisibility.uncheck();
  assert.equal(await dueResize.count(), 0);
  const resetDue = tableColumns.getByRole('button', { name: 'Reset Due width from 80 pixels', exact: true });
  await resetDue.press('Enter');
  assert.equal(await resetDue.count(), 0);
  assert.equal(await dueVisibility.evaluate((element) => element === document.activeElement), true);
  assert.equal(await dueVisibility.isChecked(), false);
  await dueVisibility.check();
  await page.keyboard.press('Escape');
  await controls.getByRole('button', { name: 'Save view', exact: true }).click();
  await controls.getByText('View saved to this vault.', { exact: true }).waitFor();
  const otherTableFile = JSON.parse(await readFile(join(vault, 'database-views', DB, `${otherTableId}.json`), 'utf8'));
  assert.deepEqual(otherTableFile.settings.columnWidths, { [STATUS]: 80 });
  await switchSavedView('My table');
  await page.getByRole('button', { name: /^Columns,/ }).click();
  assert.deepEqual(await visibleColumnIds(), expectedTableColumnOrder, 'Table column order changed when switching views');
  assert.equal(Math.round((await statusHeader.boundingBox()).width), savedStatusWidth);
  await page.getByRole('button', { name: 'Reset widths', exact: true }).click();
  assert.deepEqual(await visibleColumnIds(), expectedTableColumnOrder, 'Reset widths changed order or visibility');
  await page.keyboard.press('Escape');
  await controls.getByRole('button', { name: 'Save view', exact: true }).click();
  await controls.getByText('View saved to this vault.', { exact: true }).waitFor();
  const resetTableFile = JSON.parse(await readFile(join(vault, 'database-views', DB, `${tableId}.json`), 'utf8'));
  assert.equal(resetTableFile.version, 3);
  assert.equal(resetTableFile.settings.columnWidths, undefined);
  await switchSavedView('Other table');
  assert.equal(Math.round((await statusHeader.boundingBox()).width), 80);
  // Simulate a view carried over from a schema with an extra property.
  const removedProperty = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const otherTablePath = join(vault, 'database-views', DB, `${otherTableId}.json`);
  await writeFile(otherTablePath, JSON.stringify({
    ...otherTableFile,
    settings: { ...otherTableFile.settings, columnWidths: { [STATUS]: 80, [removedProperty]: 240 } },
  }));
  await page.reload();
  await page.getByRole('button', { name: 'Databases', exact: true }).click();
  await page.getByText('Widths for missing properties are ignored. Save this view to remove those widths.').waitFor();
  assert.equal(Math.round((await statusHeader.boundingBox()).width), 80);
  await controls.getByRole('button', { name: 'Save view', exact: true }).click();
  await controls.getByText('View saved to this vault.', { exact: true }).waitFor();
  const cleanedWidths = JSON.parse(await readFile(otherTablePath, 'utf8'));
  assert.deepEqual(cleanedWidths, otherTableFile, 'Removing a stale width changed another view preference');
  await switchSavedView('My list');
  await page.getByRole('button', { name: /^Columns,/ }).click();
  assert.equal(await page.getByRole('button', { name: 'Reset widths', exact: true }).count(), 0);
  assert.deepEqual(await visibleColumnIds(), expectedListColumnOrder, 'List column order changed when switching views');
  await page.keyboard.press('Escape');

  // Notion-style row open modes: Sheet is the default, Dialog switches inside the
  // peek menu, and Full screen keeps the original full-page navigation.
  const openRowsIn = page.getByRole('combobox', { name: 'Open database rows in', exact: true });
  await openRowsIn.waitFor();
  assert.equal((await openRowsIn.textContent()).trim(), 'Side peek (Sheet)', 'Database rows should open in the side sheet by default');

  await page.getByRole('button', { name: alpha.title, exact: true }).click();
  const sheetPeek = page.locator('[role="dialog"][aria-label="Note side peek"]');
  await sheetPeek.waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Note title', exact: true }).count(), 0, 'Side peek must not replace the full note editor');
  await sheetPeek.getByRole('button', { name: 'Edit Status in peek', exact: true }).click();
  await sheetPeek.getByRole('button', { name: 'Status in peek', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Done', exact: true }).click();
  await sheetPeek.locator('dd').getByRole('button', { name: 'Save', exact: true }).click();
  await sheetPeek.locator('dd').getByText('Done', { exact: true }).waitFor();
  // Restore the original status so later board/calendar expectations stay stable.
  await sheetPeek.getByRole('button', { name: 'Edit Status in peek', exact: true }).click();
  await sheetPeek.getByRole('button', { name: 'Status in peek', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Ready', exact: true }).click();
  await sheetPeek.locator('dd').getByRole('button', { name: 'Save', exact: true }).click();
  await sheetPeek.locator('dd').getByText('Ready', { exact: true }).waitFor();
  await page.waitForTimeout(750);

  await sheetPeek.getByRole('button', { name: 'Peek options', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Center peek (Dialog)', exact: true }).click();
  const dialogPeek = page.locator('[role="dialog"][aria-label="Note dialog peek"]');
  await dialogPeek.waitFor();
  assert.equal(await sheetPeek.count(), 0, 'Switching to Center peek should replace the side sheet');
  await dialogPeek.getByRole('button', { name: 'Edit Estimate in peek', exact: true }).click();
  await dialogPeek.getByRole('spinbutton', { name: 'Estimate in peek', exact: true }).fill('7');
  await dialogPeek.locator('dd').getByRole('button', { name: 'Save', exact: true }).click();
  await dialogPeek.locator('dd').getByText('7', { exact: true }).waitFor();
  await page.waitForTimeout(750);

  await dialogPeek.getByRole('button', { name: 'Peek options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open full screen', exact: true }).click();
  await page.getByRole('textbox', { name: 'Note title', exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Note title', exact: true }).inputValue(), alpha.title);
  assert.equal(await page.locator('[role="dialog"][aria-label="Note dialog peek"]').count(), 0);
  await page.getByRole('button', { name: 'Databases', exact: true }).click();
  await page.getByRole('heading', { name: 'View tests', exact: true }).waitFor();
  await page.getByRole('button', { name: /View tests/ }).click();
  await controls.getByRole('combobox', { name: 'View', exact: true }).waitFor();
  await openRowsIn.click();
  await page.getByRole('option', { name: 'Full screen (Page)', exact: true }).click();
  assert.equal((await openRowsIn.textContent()).trim(), 'Full screen (Page)', 'Choosing Full screen should update the shared preference');

  await page.getByRole('button', { name: alpha.title, exact: true }).click();
  await page.getByRole('textbox', { name: 'Note title', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Databases', exact: true }).click();
  await page.getByRole('heading', { name: 'View tests', exact: true }).waitFor();
  await page.getByRole('button', { name: /View tests/ }).click();
  await controls.getByRole('combobox', { name: 'View', exact: true }).waitFor();

  // Gallery cards use the same filtered/sorted rows and property renderers.
  const galleryId = await createView('My gallery', 'gallery');
  const gallery = page.getByRole('region', { name: 'Database gallery view' });
  await gallery.getByRole('listitem', { name: alpha.title }).waitFor();
  await gallery.getByRole('listitem', { name: beta.title }).waitFor();
  assert.match(await gallery.getByRole('listitem', { name: alpha.title }).innerText(), /Ready/);
  const galleryFile = JSON.parse(await readFile(join(vault, 'database-views', DB, `${galleryId}.json`), 'utf8'));
  assert.equal(galleryFile.version, 3);
  assert.equal(galleryFile.type, 'gallery');
  await gallery.getByRole('button', { name: alpha.title, exact: true }).click();
  await page.getByRole('textbox', { name: 'Note title', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Databases', exact: true }).click();
  await page.getByRole('heading', { name: 'View tests', exact: true }).waitFor();
  await page.getByRole('button', { name: /View tests/ }).click();

  // Keyboard reordering persists stable view IDs in the hidden manifest.
  const reorder = controls.getByRole('group', { name: 'Reorder saved views' });
  await reorder.waitFor();
  const orderNames = () => reorder.getByRole('listitem').locator('span').allInnerTexts();
  async function moveView(name, direction) {
    const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === `/api/databases/${DB}/views/order`);
    await reorder.getByRole('button', { name: `Move ${name} ${direction}`, exact: true }).press('Enter');
    assert.equal((await saved).status(), 200);
    await controls.getByText('View order saved.', { exact: true }).waitFor();
  }
  const initialOrder = await orderNames();
  const expectedOrder = ['My gallery', ...initialOrder.filter((name) => name !== 'My gallery')];
  const galleryIndex = initialOrder.indexOf('My gallery');
  for (let step = 0; step < galleryIndex; step += 1) await moveView('My gallery', 'up');
  if (galleryIndex === 0) {
    await moveView('My gallery', 'down');
    await moveView('My gallery', 'up');
  }
  assert.deepEqual(await orderNames(), expectedOrder);
  const idsByName = { 'My table': tableId, 'My list': listId, 'Other table': otherTableId, 'My gallery': galleryId };
  const orderFile = JSON.parse(await readFile(join(vault, '.nodus-orders', 'database-views', `${DB}.json`), 'utf8'));
  assert.deepEqual(orderFile.viewIds, expectedOrder.map((name) => idsByName[name]));
  const storedOrder = (await request(`/api/databases/${DB}/views/order`)).order;
  assert.equal(orderFile.revision, storedOrder.revision);
  assert.ok(storedOrder.revision >= 1);
  await page.reload();
  await page.getByRole('button', { name: 'Databases', exact: true }).click();
  await page.getByRole('heading', { name: 'View tests', exact: true }).waitFor();
  await page.getByRole('button', { name: /View tests/ }).click();
  await reorder.waitFor();
  assert.deepEqual(await orderNames(), expectedOrder);
  assert.match(await selector.innerText(), /My gallery/);

  const boardId = await createView('My board', 'kanban');
  const board = page.getByRole('region', { name: 'Kanban grouped by Status' });
  await board.getByRole('region', { name: 'Ready column' }).getByRole('article', { name: alpha.title }).waitFor();
  await board.getByRole('region', { name: 'Unassigned column' }).getByRole('article', { name: beta.title }).waitFor();
  await board.getByRole('button', { name: `Move ${alpha.title}`, exact: true }).press('Enter');
  const editor = page.getByRole('region', { name: 'Edit card property' });
  assert.equal(await editor.evaluate((element) => element === document.activeElement), true, 'Move card did not focus the editor');
  await editor.getByRole('button', { name: 'Edit card Status', exact: true }).press('Enter');
  await page.getByRole('menuitemradio', { name: 'Done', exact: true }).press('Enter');
  await editor.getByRole('button', { name: 'Save card', exact: true }).press('Enter');
  await board.getByRole('region', { name: 'Done column' }).getByRole('article', { name: alpha.title }).waitFor();
  await board.getByRole('button', { name: `Move ${alpha.title}`, exact: true }).click();
  await editor.getByRole('button', { name: 'Clear value', exact: true }).click();
  await editor.getByRole('button', { name: 'Save card', exact: true }).click();
  await board.getByRole('region', { name: 'Unassigned column' }).getByRole('article', { name: alpha.title }).waitFor();
  const cleared = await request(`/api/notes/${alpha.id}/properties`);
  assert.equal(Object.hasOwn(cleared.rows[0].values, STATUS), false);

  await controls.getByRole('button', { name: 'Duplicate view', exact: true }).click();
  await page.getByRole('dialog', { name: 'Duplicate saved view' }).getByRole('button', { name: 'Create duplicate', exact: true }).click();
  await controls.getByText('View saved to this vault.', { exact: true }).waitFor();
  assert.match(await selector.innerText(), /My board copy/);
  await controls.getByRole('button', { name: 'Rename view', exact: true }).click();
  const rename = page.getByRole('dialog', { name: 'Rename saved view' });
  await rename.getByLabel('View name', { exact: true }).fill('Board duplicate');
  await rename.getByRole('button', { name: 'Rename and save', exact: true }).click();
  await rename.waitFor({ state: 'hidden' });
  await controls.getByRole('button', { name: 'Delete view', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete view', exact: true }).click();
  await controls.getByText('View deleted. Notes were kept.', { exact: true }).waitFor();

  const calendarId = await createView('My calendar', 'calendar');
  await page.getByText('Loading calendar events…', { exact: true }).waitFor();
  failTasks = false;
  releaseTasks();
  await page.getByRole('alert').filter({ hasText: 'Injected task loading failure' }).waitFor();
  await page.getByRole('alert').filter({ hasText: 'Injected task loading failure' }).getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByText('Loading calendar events…', { exact: true }).waitFor({ state: 'hidden' });
  await page.getByLabel('Month', { exact: true }).fill('2026-10');
  const calendar = page.getByRole('region', { name: 'Calendar by Due' });
  await calendar.getByRole('button', { name: '+3 more', exact: true }).waitFor();
  const undated = calendar.getByRole('region', { name: 'Undated calendar events' });
  await undated.getByRole('button', { name: /Beta card — Missing start date/ }).waitFor();
  await undated.getByRole('button', { name: /Invalid duplicate.*Invalid start date/ }).waitFor();
  await calendar.getByText('No events on this day.', { exact: true }).waitFor();
  const oct28 = calendar.getByRole('button', { name: /Select .*Oct 28/ });
  await oct28.click();
  await oct28.press('ArrowRight');
  assert.equal(await calendar.getByRole('button', { name: /Select .*Oct 29/ }).getAttribute('aria-pressed'), 'true');
  await calendar.getByRole('button', { name: 'Next month', exact: true }).click();
  assert.equal(await page.getByLabel('Month', { exact: true }).inputValue(), '2026-11');
  await calendar.getByRole('button', { name: 'Previous month', exact: true }).click();
  assert.equal(await page.getByLabel('Month', { exact: true }).inputValue(), '2026-10');
  await calendar.getByRole('button', { name: /Select .*Oct 28/ }).click();
  const agenda = calendar.getByRole('region', { name: /Agenda for/ });
  await agenda.getByText(alpha.title, { exact: true }).waitFor();
  await agenda.getByText('Plan deployment', { exact: true }).waitFor();
  await agenda.getByText('Completed deployment', { exact: true }).waitFor();
  await calendar.getByRole('button', { name: '+3 more', exact: true }).click();
  await calendar.getByRole('article', { name: 'Overflow C', exact: true }).waitFor();
  assert.equal((await request(`/api/notes/${calendarTasks.note.id}`)).note.body.includes('[due:2026-11-30]'), true, 'Calendar placement modified the task due date');
  await calendar.getByRole('button', { name: 'Week', exact: true }).click();
  await calendar.getByRole('button', { name: 'Next week', exact: true }).click();
  await calendar.getByRole('button', { name: 'Previous week', exact: true }).click();
  await calendar.getByRole('button', { name: 'Day', exact: true }).click();
  await calendar.getByRole('button', { name: 'Next day', exact: true }).click();
  await calendar.getByRole('button', { name: 'Previous day', exact: true }).click();
  await calendar.getByRole('button', { name: 'Month', exact: true }).click();
  await calendar.getByRole('button', { name: /Select .*Oct 28/ }).waitFor();

  await calendar.getByRole('button', { name: 'Timeline', exact: true }).click();
  const timeline = calendar.getByRole('list', { name: '2026-10 timeline', exact: true });
  assert.equal(await timeline.getByRole('listitem').count(), 31);
  const timelineDay = timeline.getByRole('listitem', { name: /Oct 28/ });
  const timelineOverflow = timelineDay.getByRole('button', { name: '+3 more', exact: true });
  if (await timelineOverflow.getAttribute('aria-expanded') !== 'true') await timelineOverflow.click();
  await timelineDay.getByRole('article', { name: alpha.title, exact: true }).waitFor();
  await timelineDay.getByRole('button', { name: 'Scheduled task: Plan deployment', exact: true }).waitFor();
  await timelineDay.getByRole('button', { name: 'Scheduled task: Completed deployment', exact: true }).waitFor();
  await calendar.getByRole('button', { name: 'Next timeline', exact: true }).click();
  await calendar.getByRole('list', { name: '2026-11 timeline', exact: true }).waitFor();
  await calendar.getByText('No events on this day.', { exact: true }).waitFor();
  await undated.getByRole('button', { name: /Beta card/ }).waitFor();
  await calendar.getByRole('button', { name: 'Previous timeline', exact: true }).click();
  await calendar.getByRole('button', { name: 'Month', exact: true }).click();

  await undated.getByRole('button', { name: 'Edit date', exact: true }).click();
  const calendarEditor = page.getByRole('dialog', { name: 'Edit Calendar dates' });
  assert.equal(await calendarEditor.getByLabel('Start date', { exact: true }).evaluate((input) => input === document.activeElement), true, 'Date editor did not move keyboard focus into the dialog');
  await calendarEditor.getByLabel('Start date', { exact: true }).fill('2026-10-30');
  await calendarEditor.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal((await request(`/api/notes/${beta.id}/properties`)).rows[0].values[DATE], undefined, 'Cancel changed the source date');
  const invalidTask = undated.getByRole('button', { name: /Invalid duplicate.*Invalid start date/ });
  await invalidTask.locator('..').getByRole('button', { name: 'Schedule', exact: true }).click();
  const taskDateEditor = page.getByRole('dialog', { name: 'Schedule task' });
  await taskDateEditor.getByLabel('Scheduled date', { exact: true }).fill('2026-10-28');
  expectedFailures.push(['PUT', `/api/notes/${calendarTasks.note.id}/tasks/schedule`, 422]);
  await taskDateEditor.getByRole('button', { name: 'Save dates', exact: true }).click();
  await taskDateEditor.getByRole('alert').filter({ hasText: /duplicate|invalid/i }).waitFor();
  assert((await request(`/api/notes/${calendarTasks.note.id}`)).note.body.includes('[scheduled:2026-10-28] [scheduled:2026-10-29]'), 'Rejected duplicate metadata was rewritten');
  await taskDateEditor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await undated.getByRole('button', { name: 'Edit date', exact: true }).click();
  await calendarEditor.getByLabel('Start date', { exact: true }).fill('2026-10-29');
  await calendarEditor.getByRole('button', { name: 'Save dates', exact: true }).click();
  await calendarEditor.waitFor({ state: 'hidden' });
  assert.equal((await request(`/api/notes/${beta.id}/properties`)).rows[0].values[DATE], '2026-10-29');
  await calendar.locator(`[data-note-open="${beta.id}"]`).waitFor({ timeout: 5000 }).catch(async () => {
    assert.fail(`Calendar projection did not refresh after a successful write. Calendar text: ${await calendar.innerText()}; row projection: ${JSON.stringify((await request(`/api/databases/${DB}/rows`)).rows.find((row) => row.noteId === beta.id))}`);
  });
  await page.getByRole('button', { name: 'Create note on 2026-10-30', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'Create a dated note' });
  await create.getByLabel('Title', { exact: true }).fill('Created from calendar');
  await create.getByRole('button', { name: 'Create note and add date', exact: true }).click();
  await create.waitFor({ state: 'hidden' });
  await calendar.getByRole('article', { name: 'Created from calendar' }).waitFor();
  const created = (await request('/api/notes')).notes.find((note) => note.title === 'Created from calendar');
  assert(created);
  assert.equal((await request(`/api/notes/${created.id}/properties`)).rows[0].values[DATE], '2026-10-30');

  // A real external note edit must reject the stale Calendar date draft.
  await calendar.getByRole('article', { name: beta.title }).getByRole('button', { name: 'Edit date', exact: true }).click();
  await calendarEditor.getByLabel('Start date', { exact: true }).fill('2026-11-01');
  const latestBeta = (await request(`/api/notes/${beta.id}`)).note;
  await request(`/api/notes/${beta.id}`, 'PUT', { title: latestBeta.title, body: 'External body edit is preserved.', baseHash: latestBeta.contentHash });
  expectedFailures.push(['PUT', `/api/notes/${beta.id}/calendar-range`, 409]);
  await calendarEditor.getByRole('button', { name: 'Save dates', exact: true }).click();
  await calendarEditor.getByRole('alert').filter({ hasText: /changed|conflict|refresh/i }).waitFor();
  await calendarEditor.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal((await request(`/api/notes/${beta.id}`)).note.body, 'External body edit is preserved.');
  assert.equal((await request(`/api/notes/${beta.id}/properties`)).rows[0].values[DATE], '2026-10-29');

  // A failed second API operation keeps the created note and retries its ID.
  let injected = false;
  const propertyRoute = '**/api/notes/*/properties';
  await page.route(propertyRoute, async (route) => {
    const request = route.request();
    if (request.method() === 'PUT' && request.postDataJSON().value === '2026-10-31' && !injected) {
      injected = true;
      expectedFailures.push(['PUT', new URL(request.url()).pathname, 500]);
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'INJECTED_FAILURE', message: 'Injected date-assignment failure.' } }) });
    } else await route.continue();
  });
  await page.getByRole('button', { name: 'Create note on 2026-10-31', exact: true }).click();
  await create.getByLabel('Title', { exact: true }).fill('Retained calendar note');
  await create.getByRole('button', { name: 'Create note and add date', exact: true }).click();
  await create.getByRole('alert').filter({ hasText: 'The note was created and kept' }).waitFor();
  const kept = (await request('/api/notes')).notes.filter((note) => note.title === 'Retained calendar note');
  assert.equal(kept.length, 1);
  await create.getByRole('button', { name: 'Retry date assignment', exact: true }).click();
  await create.waitFor({ state: 'hidden' });
  await page.unroute(propertyRoute);
  assert.equal((await request('/api/notes')).notes.filter((note) => note.title === 'Retained calendar note').length, 1);
  assert.equal((await request(`/api/notes/${kept[0].id}/properties`)).rows[0].values[DATE], '2026-10-31');

  const stored = (await request(`/api/databases/${DB}/views/${calendarId}`)).view;
  await request(`/api/databases/${DB}/views/${calendarId}`, 'PUT', { view: { ...stored.view, name: 'Externally renamed' }, baseHash: stored.contentHash });
  await page.getByRole('button', { name: 'Sort descending', exact: true }).click();
  expectedFailures.push(['PUT', `/api/databases/${DB}/views/${calendarId}`, 409]);
  const staleResponse = page.waitForResponse((response) => response.status() === 409 && new URL(response.url()).pathname.endsWith(calendarId));
  await controls.getByRole('button', { name: 'Save view', exact: true }).click();
  await staleResponse;
  await controls.getByRole('alert').filter({ hasText: 'Your settings are still here' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Sort ascending', exact: true }).count(), 1, 'Stale failure lost the draft sort');
  await controls.getByRole('button', { name: 'Reload saved view', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Sort descending', exact: true }).waitFor();
  // A delayed view write can complete in storage after switching databases,
  // but must not apply its configuration or feedback to the new selection.
  let releaseSave, enteredSave;
  const barrier = new Promise((resolveBarrier) => { releaseSave = resolveBarrier; });
  const entered = new Promise((resolveEntered) => { enteredSave = resolveEntered; });
  const viewRoute = `**/api/databases/${DB}/views/${calendarId}`;
  await page.route(viewRoute, async (route) => {
    if (route.request().method() === 'PUT') { enteredSave(); await barrier; }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Sort descending', exact: true }).click();
  await controls.getByRole('button', { name: 'Save view', exact: true }).click();
  await entered;
  const completion = page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith(calendarId));
  await page.getByRole('button', { name: /Z other database —/ }).click();
  await page.getByRole('heading', { name: 'Z other database', exact: true }).waitFor();
  releaseSave();
  assert.equal((await completion).status(), 200);
  await page.waitForFunction(() => document.querySelector('[aria-label="Saved database views"] [data-slot="select-trigger"]')?.hasAttribute('disabled') === false);
  assert.equal((await selector.innerText()).trim(), 'Unsaved table');
  assert.equal(await controls.getByText('View saved to this vault.', { exact: true }).count(), 0);
  assert.equal((await request(`/api/databases/${DB}/views/${calendarId}`)).view.view.sort.direction, 'desc');
  assert.equal((await request(`/api/databases/${SECOND_DB}/views`)).views.length, 0);
  await page.unroute(viewRoute);

  // Phase 11A: create a relation property, link a record, open it, render the
  // same stable reference in every layout, and remove it again.
  const related = (await request('/api/notes', 'POST', { title: 'Related target' })).note;
  await request(`/api/databases/${SECOND_DB}/rows`, 'POST', { noteId: related.id, baseHash: related.contentHash, confirmCreate: true });
  await page.getByRole('button', { name: 'Databases', exact: true }).click();
  await page.getByRole('button', { name: /View tests/ }).click();
  await page.getByRole('heading', { name: 'View tests', exact: true }).waitFor();
  await controls.getByRole('combobox', { name: 'View', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Edit schema', exact: true }).click();
  const relationSchema = page.getByRole('dialog', { name: 'Edit database schema' });
  await relationSchema.getByRole('button', { name: 'Add property', exact: true }).click();
  await relationSchema.getByLabel('Property 6 name', { exact: true }).fill('Related');
  await relationSchema.getByLabel('Property 6 type', { exact: true }).click();
  await page.getByRole('option', { name: 'Relation', exact: true }).click();
  await relationSchema.getByLabel('Related Target database', { exact: true }).click();
  await page.getByRole('option', { name: 'Z other database', exact: true }).click();
  await relationSchema.getByLabel('Related Cardinality', { exact: true }).click();
  await page.getByRole('option', { name: 'Multiple records', exact: true }).click();
  const relationSchemaSaved = page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === `/api/databases/${DB}`);
  await relationSchema.getByRole('button', { name: 'Save schema', exact: true }).click();
  assert.equal((await relationSchemaSaved).status(), 200);
  await relationSchema.waitFor({ state: 'hidden' });
  const relationTableId = await createView('Relations table', 'table');
  await page.getByRole('button', { name: `Edit Related for ${alpha.title}`, exact: true }).click();
  await page.getByRole('button', { name: `Related for ${alpha.title}`, exact: true }).click();
  const relationSearch = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/databases/${DB}/relation-candidates` && response.status() === 200);
  await page.getByRole('combobox', { name: `Related for ${alpha.title}`, exact: true }).fill('Related target');
  await relationSearch;
  await page.getByRole('option', { name: 'Choose Related target', exact: true }).click();
  const relationSaved = page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === `/api/notes/${alpha.id}/properties`);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal((await relationSaved).status(), 200);
  const linked = page.getByRole('button', { name: /^Open related record Related target/ });
  await linked.waitFor();
  await linked.click();
  await page.getByRole('textbox', { name: 'Note title', exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Note title', exact: true }).inputValue(), 'Related target');
  await page.getByRole('button', { name: 'Databases', exact: true }).click();
  await page.getByRole('heading', { name: 'View tests', exact: true }).waitFor();
  await page.getByRole('button', { name: /View tests/ }).click();
  await page.getByRole('button', { name: /^Open related record Related target/ }).waitFor();

  // Phase 11B: add an aggregate rollup over the relation and verify it across layouts.
  await page.getByRole('button', { name: 'Edit schema', exact: true }).click();
  const rollupSchema = page.getByRole('dialog', { name: 'Edit database schema' });
  await rollupSchema.getByRole('button', { name: 'Add property', exact: true }).click();
  await rollupSchema.getByLabel('Property 7 name', { exact: true }).fill('Related count');
  await rollupSchema.getByLabel('Property 7 type', { exact: true }).click();
  await page.getByRole('option', { name: 'Rollup', exact: true }).click();
  await rollupSchema.getByLabel('Related count Relation', { exact: true }).click();
  await page.getByRole('option', { name: 'Related', exact: true }).click();
  await rollupSchema.getByLabel('Related count Operation', { exact: true }).click();
  await page.getByRole('option', { name: 'Count records', exact: true }).click();
  const rollupSchemaSaved = page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === `/api/databases/${DB}`);
  await rollupSchema.getByRole('button', { name: 'Save schema', exact: true }).click();
  assert.equal((await rollupSchemaSaved).status(), 200);
  await rollupSchema.waitFor({ state: 'hidden' });
  const rollupTableId = await createView('Rollup table', 'table');
  await page.getByLabel(`Related count for ${alpha.title}`, { exact: true }).filter({ hasText: '1' }).waitFor();

  async function selectView(name) {
    await controls.getByRole('combobox', { name: 'View', exact: true }).click();
    await page.getByRole('option', { name: new RegExp(name) }).click();
    await page.waitForTimeout(200);
    const confirmation = page.getByRole('alertdialog');
    if (await confirmation.isVisible().catch(() => false)) {
      await confirmation.getByRole('button', { name: 'Continue', exact: true }).click();
    }
  }
  await createView('Rollup gallery', 'gallery');
  const rollupGallery = page.getByRole('region', { name: 'Database gallery view' });
  const galleryCard = rollupGallery.getByRole('listitem', { name: alpha.title });
  await galleryCard.getByRole('button', { name: /^Open related record Related target/ }).waitFor();
  assert.match(await galleryCard.innerText(), /Related count\s+1/);
  await createView('Rollup list', 'list');
  const listCard = page.getByRole('region', { name: 'Database list view' }).getByRole('article', { name: alpha.title });
  await listCard.getByRole('button', { name: /^Open related record Related target/ }).waitFor();
  assert.match(await listCard.innerText(), /Related count\s+1/);
  await createView('Rollup board', 'kanban');
  const boardCard = page.getByRole('region', { name: 'Kanban grouped by Status' }).getByRole('article', { name: alpha.title });
  await boardCard.getByRole('button', { name: /^Open related record Related target/ }).waitFor();
  assert.match(await boardCard.innerText(), /Related count\s+1/);
  await createView('Rollup calendar', 'calendar');
  await page.getByLabel('Month', { exact: true }).fill('2026-10');
  const rollupCalendar = page.getByRole('region', { name: 'Calendar by Due' });
  const rollupOverflow = rollupCalendar.getByRole('button', { name: '+3 more', exact: true });
  if (await rollupOverflow.count()) await rollupOverflow.click();
  const calendarCard = rollupCalendar.getByRole('article', { name: alpha.title });
  await calendarCard.getByRole('button', { name: /^Open related record Related target/ }).waitFor();
  assert.match(await calendarCard.innerText(), /Related count\s+1/);
  await selectView('Rollup table');
  await page.getByRole('button', { name: `Edit Related for ${alpha.title}`, exact: true }).click();
  const relationRemoved = page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === `/api/notes/${alpha.id}/properties`);
  await page.getByRole('button', { name: 'Remove relation Related target', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal((await relationRemoved).status(), 200);
  await page.getByLabel(`Related count for ${alpha.title}`, { exact: true }).filter({ hasText: '0' }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^Open related record Related target/ }).count(), 0);
  assert.equal((await request(`/api/databases/${DB}/views`)).views.some((view) => view.view.id === relationTableId), true);
  assert.equal((await request(`/api/databases/${DB}/views`)).views.some((view) => view.view.id === rollupTableId), true);

  await selectView('Rollup calendar');
  await page.getByLabel('Month', { exact: true }).fill('2026-10');
  await page.getByRole('button', { name: /Select .*Oct 28/ }).click();
  const sourceBefore = (await request(`/api/notes/${alpha.id}`)).note;
  await page.getByRole('region', { name: /Agenda for/ }).getByRole('button', { name: new RegExp(`Database.*${alpha.title}`) }).click();
  await page.waitForFunction((title) => document.querySelector('#note-title')?.value === title, alpha.title);
  assert.equal((await request(`/api/notes/${alpha.id}`)).note.contentHash, sourceBefore.contentHash, 'Navigation changed source Markdown');
  async function calendarAgain() {
    await page.getByRole('button', { name: 'Databases', exact: true }).click();
    await page.getByLabel('Month', { exact: true }).fill('2026-10');
    await page.getByRole('button', { name: /Select .*Oct 28/ }).click();
  }
  const sourceUrl = `**/api/notes/${alpha.id}`;
  for (const message of ['Source deleted after Calendar projection', 'Stale source identity is unavailable']) {
    await calendarAgain();
    await page.route(sourceUrl, (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOT_FOUND', message } }) }));
    expectedFailures.push(['GET', `/api/notes/${alpha.id}`, 404]);
    await page.getByRole('region', { name: /Agenda for/ }).getByRole('button', { name: new RegExp(`Database.*${alpha.title}`) }).click();
    await page.getByText(message, { exact: true }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Note title', exact: true }).count(), 0, 'Unavailable source showed another note editor');
    await page.unroute(sourceUrl);
    assert.equal((await request(`/api/notes/${alpha.id}`)).note.contentHash, sourceBefore.contentHash);
  }
  // Hold requests across remounts: the newer Calendar must own loading,
  // projection and error state even when an obsolete response completes later.
  await page.unroute('**/api/tasks');
  const authoritativeTasks = await request('/api/tasks');
  for (const obsoleteFails of [false, true]) {
    let resolveA, enteredA, finishedA;
    const completedA = new Promise((resolve) => { finishedA = resolve; });
    const gateA = new Promise((resolve) => { resolveA = resolve; });
    const startedA = new Promise((resolve) => { enteredA = resolve; });
    let newer = false;
    await page.route('**/api/tasks', async (route) => {
      if (!newer) {
        enteredA(); await gateA;
        await route.fulfill({ status: obsoleteFails ? 500 : 200, contentType: 'application/json', body: JSON.stringify(obsoleteFails ? { error: { code: 'OLD_FAILURE', message: 'Obsolete response failure' } } : { ...authoritativeTasks, tasks: [] }) }).catch(() => {});
        finishedA();
      } else await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(authoritativeTasks) });
    });
    await calendarAgain();
    await startedA;
    await page.getByText('Loading calendar events…', { exact: true }).waitFor();
    await page.getByRole('region', { name: /Agenda for/ }).getByRole('button', { name: new RegExp(`Database.*${alpha.title}`) }).click();
    await page.waitForFunction((title) => document.querySelector('#note-title')?.value === title, alpha.title);
    newer = true;
    await calendarAgain();
    await page.getByRole('region', { name: /Agenda for/ }).getByText('Plan deployment', { exact: true }).waitFor();
    await page.getByText('Loading calendar events…', { exact: true }).waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Next month', exact: true }).click();
    resolveA();
    await completedA;
    // Flush rendering after the obsolete request has completed.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.getByLabel('Month', { exact: true }).inputValue(), '2026-11');
    assert.equal(await page.getByText('Obsolete response failure', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Previous month', exact: true }).click();
    await page.getByRole('button', { name: /Select .*Oct 28/ }).click();
    await page.getByRole('region', { name: /Agenda for/ }).getByText('Plan deployment', { exact: true }).waitFor();
    await page.unroute('**/api/tasks');
    await page.getByRole('region', { name: /Agenda for/ }).getByRole('button', { name: new RegExp(`Database.*${alpha.title}`) }).click();
    await page.waitForFunction((title) => document.querySelector('#note-title')?.value === title, alpha.title);
  }
  await calendarAgain();
  await page.getByRole('button', { name: /Select .*Oct 29/ }).click();
  const deletedSource = (await request(`/api/notes/${beta.id}`)).note;
  const beforeDeletion = (await request('/api/notes')).notes.length;
  await request(`/api/notes/${beta.id}`, 'DELETE', { baseHash: deletedSource.contentHash });
  expectedFailures.push(['GET', `/api/notes/${beta.id}`, 404]);
  await page.getByRole('region', { name: /Agenda for/ }).getByRole('button', { name: new RegExp(`Database.*${beta.title}`) }).click();
  await page.getByText(/not found/i).first().waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Note title', exact: true }).count(), 0);
  assert.equal((await request('/api/notes')).notes.length, beforeDeletion - 1, 'Unavailable navigation created a note');
  assert.equal((await request(`/api/notes/${alpha.id}`)).note.contentHash, sourceBefore.contentHash);
  const wideDb = '98989898-9898-4989-8989-989898989898';
  const wideName = 'W'.repeat(100);
  await request('/api/databases', 'POST', { database: {
    id: wideDb, name: 'Wide header fixture', properties: [{ id: NUMBER, name: wideName, type: 'number' }],
  } });
  await page.reload();
  await page.getByRole('button', { name: 'Databases', exact: true }).click();
  await page.getByRole('button', { name: /Wide header fixture/ }).click();
  const wideHeader = page.getByRole('columnheader', { name: wideName, exact: true });
  const wideHandle = wideHeader.getByRole('separator');
  await wideHandle.waitFor();
  await page.waitForFunction((name) => {
    const header = document.querySelector(`th[aria-label="${name}"]`);
    return Math.round(header?.getBoundingClientRect().width ?? 0) === 640;
  }, wideName);
  assert(await wideHeader.locator('[data-column-label]').evaluate((label) => label.scrollWidth > 640),
    'The wide fixture must exceed the default width cap');
  assert.equal(await wideHandle.getAttribute('aria-valuenow'), '640');
  assert.equal(await wideHandle.getAttribute('aria-valuetext'), '640 pixels');
  await wideHandle.press('ArrowRight');
  assert.equal(Math.round((await wideHeader.boundingBox()).width), 640);
  await wideHandle.scrollIntoViewIfNeeded();
  const wideDivider = await wideHandle.boundingBox();
  await page.mouse.move(wideDivider.x + wideDivider.width / 2, wideDivider.y + wideDivider.height / 2);
  await page.mouse.down();
  await page.mouse.move(wideDivider.x + wideDivider.width / 2 + 24, wideDivider.y + wideDivider.height / 2, { steps: 4 });
  await page.mouse.up();
  assert.equal(Math.round((await wideHeader.boundingBox()).width), 640);
  assert(failures.some(([method, path, status]) => method === 'GET' && path === '/api/tasks' && status === 500), 'Injected task failure was not observed');
  const nonTaskFailures = (items) => items.filter(([, path]) => path !== '/api/tasks');
  assert.deepEqual(nonTaskFailures(failures), nonTaskFailures(expectedFailures));
  assert.deepEqual(errors, []);
  console.log('Database views and Calendar browser smoke passed: date dialog focus/cancel/save, duplicate-task metadata validation, keyboard date movement, month/week/day navigation, database/task agenda, completed tasks, overflow, undated items, source/view conflicts, and database formula/table/list/gallery/board/relation/rollup regressions.');
} finally {
  await context?.close().catch(() => {});
  await browser?.close().catch(() => {});
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    await closed;
    clearTimeout(timer);
  }
  await rm(temporary, { recursive: true, force: true });
}
