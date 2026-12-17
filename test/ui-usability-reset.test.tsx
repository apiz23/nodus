import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AgentAccessSection, buildAgentCommand, buildAgentConfig } from '@/AgentAccessSection';
import { JournalView, formatJournalDate, selectJournalEntries } from '@/JournalView';
import { QaView } from '@/QaView';
import { buildQaWorkspacePlan, countSelectRows, findQaDatabases, findSelectOptionId } from '@/qaWorkspace';
import { DATABASE_PRESETS, applyDatabasePreset } from '@/databasePresets';
import { localToday } from '@/task-view';
import type { DatabaseDefinition } from '../src/database/schema';
import { parseDatabase, serializeDatabase } from '../src/database/schema';
import { parseDatabaseView, serializeDatabaseView, validateViewReferences } from '../src/database/database-view';
import type { UiDatabase, UiNoteSummary } from '../src/ui-server/dto';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function deterministicIdFactory(): () => string {
  let counter = 0;
  return () => {
    counter += 1;
    return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
  };
}

function note(id: string, title: string, path: string): UiNoteSummary {
  return { id, title, path, updatedAt: '2026-12-14T09:00:00.000Z', aliases: [], icon: null };
}

describe('Journal daily log archive', () => {
  it('selects and sorts daily logs newest first while ignoring regular notes', () => {
    const entries = selectJournalEntries([
      note('a', 'Daily Log 2026-12-01', 'notes/daily/2026-12-01.md'),
      note('plain', 'Regular note', 'notes/regular.md'),
      note('b', 'Daily Log 2026-12-14', 'notes/daily/2026-12-14.md'),
    ]);
    expect(entries.map((entry) => entry.date)).toEqual(['2026-12-14', '2026-12-01']);
    expect(entries[0]?.note.id).toBe('b');
    expect(formatJournalDate('2026-12-14')).toContain('2026');
  });

  it('renders a dated archive with an entry point back to Today', () => {
    const today = localToday();
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(JournalView, {
      notes: [
        note('today', `Daily Log ${today}`, `notes/daily/${today}.md`),
        note('old', 'Daily Log 2025-01-02', 'notes/daily/2025-01-02.md'),
      ],
      onOpenNote: () => {},
      onGoToday: () => {},
      sidebarCollapsed: false,
      onToggleSidebar: () => {},
    })));
    expect(html).toContain('aria-label="Journal"');
    expect(html).toContain(`aria-label="Open daily log ${today}"`);
    expect(html).toContain('aria-label="Open daily log 2025-01-02"');
    expect(html).toMatch(/Today(?:&#x27;|&apos;|')s log/);
    expect(html).toContain('>Today</');
    expect(html).toContain('2 daily logs');
  });

  it('renders an empty state when no daily log exists yet', () => {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(JournalView, {
      notes: [note('plain', 'Regular note', 'notes/regular.md')],
      onOpenNote: () => {},
      onGoToday: () => {},
      sidebarCollapsed: true,
      onToggleSidebar: () => {},
    })));
    expect(html).toContain('No daily logs yet');
    expect(html).toContain('Open Today');
  });
});

describe('QA workspace setup plan', () => {
  it('builds linked Test Cases and Bugs databases with valid UUIDs and starter views', () => {
    const plan = buildQaWorkspacePlan({ idFactory: deterministicIdFactory() });
    for (const database of [plan.bugs.definition, plan.testCases.definition]) {
      expect(database.id).toMatch(UUID_V4);
      for (const property of database.properties) {
        expect(property.id).toMatch(UUID_V4);
        for (const option of property.options ?? []) expect(option.id).toMatch(UUID_V4);
      }
    }
    const linkedBug = plan.testCases.definition.properties.find((property) => property.name === 'Linked bug');
    expect(linkedBug?.type).toBe('relation');
    expect(linkedBug?.relation?.databaseId).toBe(plan.bugs.definition.id);

    expect(plan.testCases.views.map((view) => view.type)).toEqual(['table', 'kanban']);
    expect(plan.bugs.views.map((view) => view.type)).toEqual(['table', 'kanban']);
    const status = plan.testCases.definition.properties.find((property) => property.name === 'Status');
    const kanban = plan.testCases.views.find((view) => view.type === 'kanban');
    expect(kanban?.settings?.groupPropertyId).toBe(status?.id);
    for (const view of [...plan.testCases.views, ...plan.bugs.views]) expect(view.id).toMatch(UUID_V4);
  });

  it('reuses an existing Bugs database when finishing setup and finds QA databases by name', () => {
    const existingBugsId = '12345678-1234-4123-8123-123456789012';
    const plan = buildQaWorkspacePlan({ idFactory: deterministicIdFactory(), existingBugsId });
    const linkedBug = plan.testCases.definition.properties.find((property) => property.name === 'Linked bug');
    expect(linkedBug?.relation?.databaseId).toBe(existingBugsId);

    const bugs: UiDatabase = {
      id: existingBugsId,
      name: 'Bugs',
      path: `databases/${existingBugsId}.json`,
      contentHash: '0'.repeat(64),
      properties: plan.bugs.definition.properties,
    };
    expect(findQaDatabases([bugs])).toEqual({ bugs, testCases: null });
    expect(findSelectOptionId(bugs.properties.find((property) => property.name === 'Status'), 'open')).toBeTruthy();
    expect(countSelectRows(bugs, [{ values: { [bugs.properties[0]!.id!]: bugs.properties[0]!.options![0]!.id } }])).toMatchObject({ Open: 1 });
  });

  it('plans schemas and starter views that round-trip through the real database validators', () => {
    const plan = buildQaWorkspacePlan({ idFactory: deterministicIdFactory() });
    const bugs = parseDatabase(serializeDatabase(plan.bugs.definition as DatabaseDefinition));
    const testCases = parseDatabase(serializeDatabase(plan.testCases.definition as DatabaseDefinition));
    for (const view of plan.bugs.views) validateViewReferences(parseDatabaseView(serializeDatabaseView(view)), bugs);
    for (const view of plan.testCases.views) validateViewReferences(parseDatabaseView(serializeDatabaseView(view)), testCases);
  });

  it('renders a one-click setup state when QA databases are missing', () => {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(QaView, {
      databases: [],
      onOpenDatabase: () => {},
      onOpenNote: () => {},
      onVaultUpdated: () => {},
      sidebarCollapsed: false,
      onToggleSidebar: () => {},
    })));
    expect(html).toContain('Set up QA workspace');
    expect(html).toContain('Test Cases');
    expect(html).toContain('Bugs');
    expect(html).toContain('Linked bug');
    expect(html).toContain('Status');
  });

  it('renders the configured QA hub with quick-create actions and database navigation', () => {
    const plan = buildQaWorkspacePlan({ idFactory: deterministicIdFactory() });
    const databases: UiDatabase[] = [plan.bugs, plan.testCases].map((entry) => ({
      ...entry.definition,
      path: `databases/${entry.definition.id}.json`,
      contentHash: '0'.repeat(64),
    }));
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(QaView, {
      databases,
      onOpenDatabase: () => {},
      onOpenNote: () => {},
      onVaultUpdated: () => {},
      sidebarCollapsed: true,
      onToggleSidebar: () => {},
    })));
    expect(html).toContain('New test case');
    expect(html).toContain('New bug');
    expect(html).toContain('Open database');
    expect(html).toContain('Open the database to see its rows.');
  });
});

describe('Database creation presets', () => {
  it('builds valid schemas with unique property and option IDs from a factory', () => {
    for (const preset of DATABASE_PRESETS) {
      const result = applyDatabasePreset(preset.id, deterministicIdFactory());
      expect(result.name).toBe(result.name.trim());
      const propertyIds = result.properties.map((property) => property.id);
      expect(new Set(propertyIds).size).toBe(propertyIds.length);
      if (preset.id === 'blank') {
        expect(result).toEqual({ name: '', properties: [] });
        continue;
      }
      const definition: DatabaseDefinition = {
        id: '00000000-0000-4000-8000-999999999999',
        name: result.name,
        properties: result.properties,
      };
      const parsed = parseDatabase(serializeDatabase(definition));
      expect(parsed.properties.map((property) => property.name)).toEqual(result.properties.map((property) => property.name));
    }
  });

  it('offers the expected starter templates including Test Cases and Bugs', () => {
    expect(DATABASE_PRESETS.map((preset) => preset.name)).toEqual([
      'Blank',
      'Tasks & Bugs',
      'Test Cases',
      'Bugs',
      'Projects',
    ]);
  });
});

describe('Agent access settings card', () => {
  it('builds copyable local MCP config and command for the current vault', () => {
    expect(buildAgentConfig('/tmp/my vault')).toContain('"@apiz23/nodus"');
    expect(buildAgentConfig('/tmp/my vault')).toContain('/tmp/my vault');
    expect(buildAgentCommand('/tmp/my vault')).toBe('npx @apiz23/nodus mcp --vault "/tmp/my vault"');
  });

  it('explains plain-language agent capabilities, local-only access, and hides the knowledge graph distinction', () => {
    const html = renderToStaticMarkup(
      createElement(TooltipProvider, null, createElement(AgentAccessSection, { vaultPath: '/vault/here' })),
    );
    expect(html).toContain('Local MCP server included');
    expect(html).toContain('Nothing is sent to a cloud');
    expect(html).toContain('not the visual knowledge graph');
    expect(html).toContain('npx @apiz23/nodus mcp --vault &quot;/vault/here&quot;');
    expect(html).toContain('/vault/here');
    expect(html).toContain('--read-only');
  });
});
