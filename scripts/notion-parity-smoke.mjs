import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const DB = 'a1111111-1111-4111-8111-111111111111';
const VIEW = 'a2222222-2222-4222-8222-222222222222';
const STATUS = 'a3333333-3333-4333-8333-333333333333';
const READY = 'a4444444-4444-4444-8444-444444444444';
const DONE = 'a5555555-5555-4555-8555-555555555555';
const PEOPLE_DB = 'a6666666-6666-4666-8666-666666666666';
const OWNER = 'a7777777-7777-4777-8777-777777777777';
const workspaceRoot = await mkdtemp(join(tmpdir(), 'nodus-notion-parity-'));
const root = join(workspaceRoot, 'vault');
await mkdir(root, { recursive: true });
// Inline note image: binary assets under notes/ must sync through the bucket.
await mkdir(join(root, 'notes', 'assets'), { recursive: true });
const inlineImage = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 11, 12, 13]);
await writeFile(join(root, 'notes', 'assets', 'diagram.png'), inlineImage);
process.env.NODUS_VAULT = root;
process.env.NODUS_PREFERENCES_PATH = join(workspaceRoot, 'preferences.json');
process.env.NODUS_NO_AUTO_SEED = '1';

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

/** Minimal loopback Supabase so BYOB sync can complete without the network. */
async function startMockSupabase() {
  const expectedKey = 'sb_e2e_secret_key_123456';
  const rows = new Map();
  const structured = new Map([['nodus_notes', []], ['nodus_databases', []], ['nodus_database_rows', []], ['nodus_database_views', []]]);
  const objects = new Map();
  const handler = async (req, res) => {
    if (req.headers.apikey !== expectedKey) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Invalid API key' }));
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = (req.method ?? 'GET').toUpperCase();
    if (url.pathname === '/rest/v1/nodus_files') {
      const wsFilter = url.searchParams.get('workspace_id')?.replace(/^eq\./, '');
      const pathFilter = url.searchParams.get('path')?.replace(/^eq\./, '');
      const hashFilter = url.searchParams.get('content_hash')?.replace(/^eq\./, '');
      const orFilter = url.searchParams.get('or');
      let prefixFilter = null;
      if (orFilter) {
        const match = /path\.eq\.([^,)]+)/.exec(orFilter);
        if (match?.[1]) prefixFilter = match[1];
      }
      if (method === 'GET') {
        let matched = [...rows.values()];
        if (wsFilter) matched = matched.filter((row) => row.workspace_id === wsFilter);
        if (pathFilter) matched = matched.filter((row) => row.path === pathFilter);
        if (prefixFilter) matched = matched.filter((row) => row.path === prefixFilter || row.path.startsWith(`${prefixFilter}/`));
        matched.sort((a, b) => a.path.localeCompare(b.path));
        const limit = Number(url.searchParams.get('limit') ?? '0');
        if (limit > 0) matched = matched.slice(0, limit);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(matched));
        return;
      }
      if (method === 'POST') {
        const payload = JSON.parse((await readBody(req)).toString('utf8'));
        rows.set(`${payload.workspace_id}:${payload.path}`, payload);
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([payload]));
        return;
      }
      if (method === 'PATCH') {
        const payload = JSON.parse((await readBody(req)).toString('utf8'));
        const key = `${wsFilter}:${pathFilter}`;
        const existing = rows.get(key);
        if (!existing || (hashFilter !== undefined && existing.content_hash !== hashFilter)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify([]));
          return;
        }
        const updated = { ...existing, ...payload };
        rows.set(key, updated);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([updated]));
        return;
      }
      if (method === 'DELETE') {
        rows.delete(`${wsFilter}:${pathFilter}`);
        res.writeHead(204);
        res.end();
        return;
      }
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      const table = decodeURIComponent(url.pathname.slice('/rest/v1/'.length));
      if (structured.has(table)) {
        const wsFilter = url.searchParams.get('workspace_id')?.replace(/^eq\./, '');
        if (method === 'GET') {
          let list = structured.get(table) ?? [];
          if (wsFilter) list = list.filter((item) => item.workspace_id === wsFilter);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(list));
          return;
        }
        if (method === 'DELETE') {
          structured.set(table, (structured.get(table) ?? []).filter((item) => item.workspace_id !== wsFilter));
          res.writeHead(204);
          res.end();
          return;
        }
        if (method === 'POST') {
          const incoming = JSON.parse((await readBody(req)).toString('utf8'));
          const batch = Array.isArray(incoming) ? incoming : [incoming];
          structured.set(table, [...(structured.get(table) ?? []), ...batch]);
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(batch));
          return;
        }
      }
    }
    if (url.pathname === '/storage/v1/object/list/nodus-attachments' && method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([]));
      return;
    }
    if (url.pathname.startsWith('/storage/v1/object/nodus-attachments/')) {
      const key = decodeURIComponent(url.pathname.slice('/storage/v1/object/nodus-attachments/'.length));
      if (method === 'POST') {
        objects.set(key, await readBody(req));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ Key: key }));
        return;
      }
      if (method === 'GET') {
        const buffer = objects.get(key);
        if (!buffer) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(buffer);
        return;
      }
      if (method === 'DELETE') {
        objects.delete(key);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'deleted' }));
        return;
      }
    }
    res.writeHead(404);
    res.end('Not found');
  };
  const server = createHttpServer((req, res) => { void handler(req, res); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address !== 'object' || address === null) throw new Error('Mock Supabase bind failed');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    anonKey: expectedKey,
    objects,
    close: () => new Promise((resolve, reject) => {
      server.closeAllConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}

let server;
let supabase;
let browser;
try {
  supabase = await startMockSupabase();
  server = await createServer({ configFile: 'ui/vite.config.ts', server: { port: 0, strictPort: false } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  process.env.NODUS_ALLOWED_ORIGINS = base;

  const request = async (path, method = 'GET', body) => {
    const response = await fetch(`${base}${path}`, {
      method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const text = await response.text();
    const data = text === '' ? null : JSON.parse(text);
    assert(response.ok, `${method} ${path}: ${response.status} ${text}`);
    return data;
  };

  // Enable Supabase Online mode before the first render so autosave is paused.
  await request('/api/sync/byob', 'PUT', {
    supabaseUrl: supabase.baseUrl,
    anonKey: supabase.anonKey,
    workspaceId: 'e2e-team',
  });

  const rowTitle = 'Pulse Portal release';
  const hostTitle = 'Release index';
  const diagramTitle = 'Architecture';
  await request('/api/databases', 'POST', {
    database: {
      id: PEOPLE_DB,
      name: 'People',
      properties: [{ id: 'a8888888-8888-4888-8888-888888888888', name: 'Role', type: 'text' }],
    },
  });
  await request('/api/databases', 'POST', {
    database: {
      id: DB,
      name: 'Release tracker',
      properties: [
        {
          id: STATUS,
          name: 'Status',
          type: 'select',
          options: [{ id: READY, name: 'Ready' }, { id: DONE, name: 'Done' }],
        },
        { id: OWNER, name: 'Owner', type: 'relation', relation: { databaseId: PEOPLE_DB, cardinality: 'one' } },
      ],
    },
  });
  let { note: rowNote } = await request('/api/notes', 'POST', { title: rowTitle });
  const property = await request(`/api/notes/${rowNote.id}/properties`, 'PUT', {
    databaseId: DB,
    propertyId: STATUS,
    value: READY,
    baseHash: rowNote.contentHash,
    confirmCreate: true,
  });
  rowNote = { ...rowNote, contentHash: property.contentHash };
  await request(`/api/databases/${DB}/views`, 'POST', {
    view: {
      id: VIEW,
      databaseId: DB,
      name: 'Release table',
      sort: { propertyId: 'title', direction: 'asc' },
      filters: [],
      visiblePropertyIds: [STATUS, OWNER],
      type: 'table',
      settings: {},
    },
  });
  const { note: hostNote } = await request('/api/notes', 'POST', {
    title: hostTitle,
    body: `Embedded release tracker:\n\n\`\`\`nodus-view\ndatabase: ${DB}\nview: ${VIEW}\nheight: 320\n\`\`\`\n`,
  });
  await request('/api/notes', 'POST', {
    title: diagramTitle,
    body: '# Architecture\n\n\`\`\`mermaid\nflowchart TD\n    A[Client submits ticket] --> B{Review outcome}\n    B -->|Verify| C[Create internal issue]\n\`\`\`\n',
  });

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage({ viewport: { width: 1360, height: 960 } });
  const errors = [];
  const failures = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource: the server responded with a status of 4\d\d/.test(message.text())) errors.push(message.text());
  });
  page.on('response', (response) => {
    const pathname = new URL(response.url()).pathname;
    if (pathname.startsWith('/api/') && response.status() >= 400) failures.push([response.request().method(), pathname, response.status()]);
  });

  const setRenderMode = async (name) => {
    await page.getByRole('combobox', { name: 'Markdown rendering mode', exact: true }).click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  const openNoteActions = async () => {
    await page.getByRole('button', { name: 'Note actions', exact: true }).click();
  };

  await page.goto(`${base}/app`);
  await page.getByText('Supabase · Online', { exact: true }).waitFor();
  const gotIt = page.getByRole('button', { name: 'Got it', exact: true });
  if (await gotIt.count() > 0) await gotIt.click();

  // 1. Live mode renders nodus-view and Mermaid immediately; embedded rows support
  // Sheet -> Dialog -> Full screen plus relation/row creation.
  await page.getByRole('treeitem', { name: new RegExp(`^${hostTitle} `) }).click();
  await page.getByRole('textbox', { name: 'Markdown body', exact: true }).waitFor();
  assert.equal((await page.getByRole('combobox', { name: 'Markdown rendering mode', exact: true }).textContent()).trim(), 'Live');
  const embed = page.getByRole('region', { name: 'Embedded database view: Release tracker / Release table', exact: true });
  await embed.waitFor();
  assert.equal((await page.locator('.cm-content').innerText()).includes('```nodus-view'), false, 'Live mode replaces the nodus-view fence with a table');
  const embedMode = embed.getByRole('combobox', { name: 'Open Release tracker rows in', exact: true });
  assert.equal((await embedMode.textContent()).trim(), 'Side peek (Sheet)');
  await embed.getByRole('button', { name: rowTitle, exact: true }).click();
  const sheetPeek = page.locator('[role="dialog"][aria-label="Note side peek"]');
  await sheetPeek.waitFor();
  await sheetPeek.getByRole('button', { name: 'Edit Status in peek', exact: true }).click();
  await sheetPeek.getByRole('combobox', { name: 'Status in peek', exact: true }).click();
  await page.getByRole('option', { name: 'Done', exact: true }).click();
  await sheetPeek.locator('dd').getByRole('button', { name: 'Save', exact: true }).click();
  await sheetPeek.locator('dd').getByText('Done', { exact: true }).waitFor();
  await page.waitForTimeout(750);

  // Relation properties are editable in the peek and can create the target row inline.
  await sheetPeek.getByRole('button', { name: 'Edit Owner in peek', exact: true }).click();
  await sheetPeek.getByRole('button', { name: 'Owner in peek', exact: true }).click();
  await page.getByPlaceholder('Search title, path, alias, or tag').fill('Ada Lovelace');
  await page.getByRole('option', { name: 'Create new record Ada Lovelace', exact: true }).click();
  await page.getByPlaceholder('Search title, path, alias, or tag').waitFor({ state: 'hidden' });
  await sheetPeek.locator('dd').getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(1000);
  const allNotes = await request('/api/notes');
  const ada = allNotes.notes.find((candidate) => candidate.title === 'Ada Lovelace');
  assert(ada, 'Relation quick-create should publish the new target note');
  const peopleRows = await request(`/api/databases/${PEOPLE_DB}/rows`);
  assert(peopleRows.rows.some((row) => row.noteId === ada.id), 'Quick-created relation target must join its database');
  const ownerRows = await request(`/api/databases/${DB}/rows`);
  const ownerValue = ownerRows.rows.find((row) => row.noteId === rowNote.id).values[OWNER];
  assert.equal(Array.isArray(ownerValue) ? ownerValue[0] : ownerValue, ada.id, 'Relation edit persists the created record');
  await page.waitForTimeout(750);

  await sheetPeek.getByRole('button', { name: 'Peek options', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Center peek (Dialog)', exact: true }).click();
  const dialogPeek = page.locator('[role="dialog"][aria-label="Note dialog peek"]');
  await dialogPeek.waitFor();
  assert.equal(await sheetPeek.count(), 0, 'Center peek replaced the side sheet');
  await dialogPeek.getByRole('button', { name: 'Peek options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open full screen', exact: true }).click();
  await page.getByRole('textbox', { name: 'Note title', exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Note title', exact: true }).inputValue(), rowTitle);
  assert.equal(await page.locator('[role="dialog"][aria-label="Note dialog peek"]').count(), 0);
  const rowState = await request(`/api/databases/${DB}/rows`);
  assert.equal(rowState.rows.find((row) => row.noteId === rowNote.id).values[STATUS], DONE, 'Editing a peek property persists through the database API');

  // Embed-level quick row create publishes a note, joins the database, and peeks it.
  await page.getByRole('treeitem', { name: new RegExp(`^${hostTitle} `) }).click();
  await page.getByRole('textbox', { name: 'Markdown body', exact: true }).waitFor();
  const embedAgain = page.getByRole('region', { name: 'Embedded database view: Release tracker / Release table', exact: true });
  await embedAgain.waitFor();
  const rowsBeforeCreate = (await request(`/api/databases/${DB}/rows`)).rows.length;
  await embedAgain.getByRole('button', { name: 'New row in Release tracker', exact: true }).click();
  const createdRowPeek = page.locator('[role="dialog"][aria-label="Note dialog peek"]');
  await createdRowPeek.waitFor();
  await createdRowPeek.getByText('New row', { exact: true }).first().waitFor();
  assert.equal((await request(`/api/databases/${DB}/rows`)).rows.length, rowsBeforeCreate + 1, 'Quick row create adds database membership');
  await createdRowPeek.getByRole('button', { name: 'Close center peek', exact: true }).click();
  await createdRowPeek.waitFor({ state: 'hidden' });

  // Mermaid fences render as diagrams in Live mode without entering Preview.
  await page.getByRole('treeitem', { name: new RegExp(`^${diagramTitle} `) }).click();
  const diagram = page.locator('[data-testid="mermaid-diagram"]');
  await diagram.waitFor();
  assert.match(await diagram.innerText(), /Mermaid · top down · 3 steps · 2 connections/);
  assert.equal((await page.locator('.cm-content').innerText()).includes('flowchart TD'), false, 'Live mode hides the Mermaid source until the fence is selected');

  // 2. Notion-style editor `...` menu, focus mode, connections, and Split -> full width.
  await page.getByRole('treeitem', { name: new RegExp(`^${hostTitle} `) }).click();
  await page.getByRole('textbox', { name: 'Note title', exact: true }).waitFor();
  await setRenderMode('Live');
  await openNoteActions();
  const fullWidthItem = page.getByRole('menuitemcheckbox', { name: 'Full width', exact: true });
  await fullWidthItem.waitFor();
  assert.equal(await fullWidthItem.getAttribute('aria-checked'), 'false');
  await page.getByRole('menuitemcheckbox', { name: 'Focus mode', exact: true }).waitFor();
  await page.getByRole('menuitem', { name: 'Connections', exact: true }).waitFor();
  await page.getByRole('menuitem', { name: 'Page information', exact: true }).waitFor();
  await page.getByRole('menuitem', { name: 'Page information', exact: true }).click();
  const pageInfo = page.getByRole('dialog', { name: 'Page information', exact: true });
  await pageInfo.waitFor();
  assert.match(await pageInfo.innerText(), /SHA-256/);
  await page.keyboard.press('Escape');
  await pageInfo.waitFor({ state: 'hidden' });
  await openNoteActions();
  await page.getByRole('menuitem', { name: 'Connections', exact: true }).click();
  const connections = page.getByRole('dialog', { name: 'Connections', exact: true });
  await connections.waitFor();
  await page.keyboard.press('Escape');
  await connections.waitFor({ state: 'hidden' });
  await openNoteActions();
  await fullWidthItem.click();
  await page.waitForFunction(() => document.querySelector('[class*="max-w-none"][class*="lg:px-12"]') !== null);
  await openNoteActions();
  assert.equal(await page.getByRole('menuitemcheckbox', { name: 'Full width', exact: true }).getAttribute('aria-checked'), 'true');
  await page.getByRole('menuitemcheckbox', { name: 'Focus mode', exact: true }).click();
  await page.getByText('Focus mode is on — the sidebar is hidden.').waitFor();
  await openNoteActions();
  await page.getByRole('menuitemcheckbox', { name: 'Focus mode', exact: true }).click();
  await page.getByText('Focus mode is on — the sidebar is hidden.').waitFor({ state: 'hidden' });

  await setRenderMode('Split');
  await page.getByRole('article', { name: 'Markdown preview', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('[class*="max-w-none"][class*="lg:px-12"]') !== null);
  const storedEditor = await page.evaluate(() => {
    const raw = localStorage.getItem('nodus-workspace-preferences-v1');
    const workspaces = raw === null ? {} : JSON.parse(raw).workspaces ?? {};
    return Object.values(workspaces)[0]?.preferences?.editor ?? null;
  });
  assert.deepEqual(storedEditor, { width: 'full', mode: 'live', layout: 'split', splitRatio: 0.5 }, 'Split persists full width in workspace preferences');

  // 3. Supabase Online mode: no autosave, manual save, M badge, sync clears to Synced.
  await setRenderMode('Live');
  const pendingBadge = page.getByRole('button', { name: /local sync changes?$/ });
  await pendingBadge.waitFor();
  await pendingBadge.click();
  const pendingPopover = page.getByRole('dialog', { name: 'Pending Supabase sync changes', exact: true });
  await pendingPopover.waitFor();
  const initialSyncResponse = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/sync/byob/sync');
  await pendingPopover.getByRole('button', { name: 'Sync now', exact: true }).click();
  assert.equal((await initialSyncResponse).status(), 200);
  await pendingPopover.waitFor({ state: 'hidden' });
  await page.getByTitle(/All tracked files match Supabase/).waitFor();
  assert.deepEqual(
    Array.from(supabase.objects.get('e2e-team/notes/assets/diagram.png') ?? []),
    Array.from(inlineImage),
    'Inline note images sync through the attachment bucket',
  );

  const notePuts = [];
  page.on('request', (req) => {
    const pathname = new URL(req.url()).pathname;
    if (req.method() === 'PUT' && pathname === `/api/notes/${hostNote.id}`) notePuts.push(pathname);
  });
  const body = page.getByRole('textbox', { name: 'Markdown body', exact: true });
  await body.fill(`Embedded release tracker:\n\nManual save draft.\n\n\`\`\`nodus-view\ndatabase: ${DB}\nview: ${VIEW}\nheight: 320\n\`\`\`\n`);
  await page.getByText('Unsaved · Manual save', { exact: true }).waitFor();
  await page.waitForTimeout(1200);
  assert.equal(notePuts.length, 0, 'Typing must not autosave while Supabase Online mode is connected');

  const manualSave = page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === `/api/notes/${hostNote.id}`);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal((await manualSave).status(), 200);
  await page.getByText('Saved', { exact: true }).waitFor();
  const modifiedNote = page.getByRole('treeitem', { name: new RegExp(`^${hostTitle} .*Modified locally — not yet synced to Supabase`) });
  await modifiedNote.waitFor();
  const modifiedBadge = page.getByRole('button', { name: '1 local sync change', exact: true });
  await modifiedBadge.click();
  const modifiedPopover = page.getByRole('dialog', { name: 'Pending Supabase sync changes', exact: true });
  await modifiedPopover.waitFor();
  await modifiedPopover.getByText('Pending Sync Changes', { exact: true }).waitFor();
  assert.match(await modifiedPopover.innerText(), /1M · 0U · 0D/);
  assert.match(await modifiedPopover.innerText(), new RegExp(hostTitle));
  await page.keyboard.press('Escape');
  await modifiedPopover.waitFor({ state: 'hidden' });

  // On-demand remote diff: one-off comparison, side-by-side preview, no polling.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const checkRemote = page.getByRole('button', { name: 'Check remote', exact: true });
  await checkRemote.click();
  const comparison = page.locator('[aria-label="Supabase remote comparison"]');
  await comparison.waitFor();
  assert.match(await comparison.innerText(), /Remote check · 1 ahead · 0 behind · 0 conflicting/, 'Only the manually saved note should be ahead');
  assert.match(await comparison.innerText(), /notes\/release-index\.md/);
  assert.match(await comparison.innerText(), /Manual save draft/);
  await page.getByRole('treeitem', { name: new RegExp(`^${hostTitle} `) }).click();
  await page.getByRole('textbox', { name: 'Markdown body', exact: true }).waitFor();

  await page.getByRole('button', { name: '1 local sync change', exact: true }).click();
  const syncPopover = page.getByRole('dialog', { name: 'Pending Supabase sync changes', exact: true });
  await syncPopover.waitFor();
  const syncResponse = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/sync/byob/sync');
  await syncPopover.getByRole('button', { name: 'Sync now', exact: true }).click();
  assert.equal((await syncResponse).status(), 200);
  await syncPopover.waitFor({ state: 'hidden' });
  await page.getByTitle(/All tracked files match Supabase/).waitFor();
  await page.getByRole('treeitem', { name: /Modified locally — not yet synced to Supabase/ }).waitFor({ state: 'detached' });
  assert.match(await page.getByRole('treeitem', { name: new RegExp(`^${hostTitle} `) }).getAttribute('aria-label'), new RegExp(`^${hostTitle} `));

  assert.deepEqual(failures, []);
  assert.deepEqual(errors, []);
  console.log('Notion parity smoke passed: Live mode renders loopback nodus-view tables and Mermaid diagrams immediately; embedded rows open in Sheet, switch to Dialog, persist property edits, create relation targets and rows inline, and jump to Full screen; editor `...` menu exposes Full width, Focus mode, Connections, and Page information; Split promotes the editor to full width; Supabase Online mode pauses autosave, manual save yields an M badge, an on-demand remote check shows the ahead diff side by side, and Sync now clears indicators to Synced.');
} finally {
  await browser?.close();
  await supabase?.close();
  await server?.close();
  await rm(workspaceRoot, { recursive: true, force: true });
}
