import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diagnoseDatabaseView } from '../src/database/database-view.js';
import { projectRelations } from '../src/database/relations.js';
import { FileSystemVault } from '../src/storage/fs/vault.js';

describe('repo demo vault', () => {
  it('loads the OC Global Technology hub, 4 shared databases, master views, autoIds, relations, rollups, and formulas cleanly', async () => {
    const vault = await FileSystemVault.open(resolve('vault'));
    try {
      const health = await vault.checkHealth();
      expect(health.issues).toEqual([]);

      const snap = await vault.databaseRowsSnapshot();
      expect(snap.databases).toHaveLength(4);
      expect(snap.notes.length).toBeGreaterThanOrEqual(42);

      const schemas = new Map(snap.databases.map((entry) => [entry.database.id, entry.database]));
      for (const entry of snap.databases) {
        const views = await vault.listDatabaseViews(entry.database.id);
        expect(views.length).toBeGreaterThan(0);
        for (const item of views) {
          expect(diagnoseDatabaseView(item.view, entry.database)).toEqual([]);
        }
      }

      const projection = projectRelations(snap.notes.map((n) => n.note), schemas);
      expect(projection.diagnostics).toEqual([]);

      const testsDatabaseId = '33333333-3333-4333-8333-333333333333';
      let linkedCount = 0;
      for (const memberships of projection.rows.values()) {
        const row = memberships.get(testsDatabaseId);
        if (row && Number(row.values['d0000003-0000-4000-8000-000000000013']) > 0) {
          linkedCount += 1;
        }
      }
      expect(linkedCount).toBe(6);

      const bugsSchema = schemas.get('22222222-2222-4222-8222-222222222222')!;
      expect(bugsSchema.properties.find((prop) => prop.name === 'Bug ID')?.autoId).toEqual({ prefix: 'BUG-', padLength: 3 });

      const runsDatabaseId = '44444444-4444-4444-8444-444444444444';
      const passRates: number[] = [];
      for (const memberships of projection.rows.values()) {
        const row = memberships.get(runsDatabaseId);
        if (row && typeof row.values['d0000004-0000-4000-8000-000000000009'] === 'number') {
          passRates.push(row.values['d0000004-0000-4000-8000-000000000009']);
        }
      }
      expect(passRates.sort((a, b) => a - b)).toEqual([85, 88, 96, 97]);
    } finally {
      vault.dispose();
    }
  });
});
