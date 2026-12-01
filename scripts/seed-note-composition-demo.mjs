#!/usr/bin/env node
/**
 * Seed the OC Global Technology hub-and-spoke QA workspace modeled on the
 * user's Notion intranet + staging workflows:
 * - Home hub, Internship & QA Dashboard, QA Reporting Guide, agent-conventions, Proposal
 * - Project hubs: O'Zone, O'Care, O'Chat (mobile checklist), OTalk (QA report),
 *   OC Global Tech (labelled DB views), O'Track (spec tree with subpages)
 * - 4 shared databases: Documentation & UI Checklist, Bug Tracker (autoId + relation),
 *   Test Case Repository (autoId + Linked Bugs + Bug Count rollup), Test Run Log (autoId + Pass Rate formula)
 * - Master saved views embedded across project hubs via inline `filter:` overrides (zero view sprawl)
 * - Zero plaintext secrets
 *
 *   node scripts/seed-note-composition-demo.mjs /tmp/nodus-ocgt-demo
 *   node scripts/seed-note-composition-demo.mjs vault --force
 */
import { access, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { otrackProposalBaseBody, otrackSubpages } from './otrack-demo-data.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoOtrackAssetsDir = resolve(scriptDir, '..', 'vault', 'notes', 'OC Global Technology', 'Projects', "O'Track", 'assets');

const args = process.argv.slice(2);
const force = args.includes('--force');
const targetArg = args.find((item) => item !== '--force');
if (!targetArg) {
  console.error('Usage: node scripts/seed-note-composition-demo.mjs <target-directory> [--force]');
  process.exit(2);
}

const target = resolve(targetArg);
if (!force) {
  try {
    await access(join(target, 'notes'));
    console.error(`Refusing to overwrite existing vault at ${target} (pass --force to replace demo data)`);
    process.exit(2);
  } catch {
    // Expected when seeding a fresh path.
  }
}

const D = {
  docs: '11111111-1111-4111-8111-111111111111',
  bugs: '22222222-2222-4222-8222-222222222222',
  tests: '33333333-3333-4333-8333-333333333333',
  runs: '44444444-4444-4444-8444-444444444444',
};

const V = {
  docsMaster: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  docsBoard: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  bugsMaster: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  bugsBoard: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
  bugsGallery: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
  testsMaster: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
  testsBoard: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
  testsList: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3',
  testsGallery: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc4',
  testsCalendar: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc5',
  runsMaster: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
  runsCalendar: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
};

const P = {
  // Documentation & UI Checklist
  docsTrack: 'd0000001-0000-4000-8000-000000000001',
  docsProject: 'd0000001-0000-4000-8000-000000000002',
  docsFeature: 'd0000001-0000-4000-8000-000000000003',
  docsStatus: 'd0000001-0000-4000-8000-000000000004',
  docsOwner: 'd0000001-0000-4000-8000-000000000005',
  docsVersion: 'd0000001-0000-4000-8000-000000000006',

  // Bug Tracker
  bugId: 'd0000002-0000-4000-8000-000000000001',
  bugSeverity: 'd0000002-0000-4000-8000-000000000002',
  bugStatus: 'd0000002-0000-4000-8000-000000000003',
  bugProject: 'd0000002-0000-4000-8000-000000000004',
  bugFeature: 'd0000002-0000-4000-8000-000000000005',
  bugVersion: 'd0000002-0000-4000-8000-000000000006',
  bugReported: 'd0000002-0000-4000-8000-000000000007',
  bugOwner: 'd0000002-0000-4000-8000-000000000008',
  bugTestCase: 'd0000002-0000-4000-8000-000000000009',

  // Test Case Repository
  testId: 'd0000003-0000-4000-8000-000000000001',
  testProject: 'd0000003-0000-4000-8000-000000000002',
  testModule: 'd0000003-0000-4000-8000-000000000003',
  testFeature: 'd0000003-0000-4000-8000-000000000004',
  testPlatform: 'd0000003-0000-4000-8000-000000000005',
  testStatus: 'd0000003-0000-4000-8000-000000000006',
  testPriority: 'd0000003-0000-4000-8000-000000000007',
  testBy: 'd0000003-0000-4000-8000-000000000008',
  testActual: 'd0000003-0000-4000-8000-000000000009',
  testDate: 'd0000003-0000-4000-8000-000000000010',
  testVersion: 'd0000003-0000-4000-8000-000000000011',
  testLinkedBugs: 'd0000003-0000-4000-8000-000000000012',
  testBugCount: 'd0000003-0000-4000-8000-000000000013',

  // Test Run Log
  runId: 'd0000004-0000-4000-8000-000000000001',
  runProject: 'd0000004-0000-4000-8000-000000000002',
  runModule: 'd0000004-0000-4000-8000-000000000003',
  runDate: 'd0000004-0000-4000-8000-000000000004',
  runTotal: 'd0000004-0000-4000-8000-000000000005',
  runPassed: 'd0000004-0000-4000-8000-000000000006',
  runFailed: 'd0000004-0000-4000-8000-000000000007',
  runBlocked: 'd0000004-0000-4000-8000-000000000008',
  runPassRate: 'd0000004-0000-4000-8000-000000000009',
};

const select = (id, name) => ({ id, name });
const projectOptions = (prefix) => [
  select(`${prefix}1`, "O'Zone"),
  select(`${prefix}2`, "O'Care"),
  select(`${prefix}3`, "O'Chat"),
  select(`${prefix}4`, 'OTalk'),
  select(`${prefix}5`, 'OC Global Tech'),
  select(`${prefix}6`, "O'Track"),
];
const featureOptions = (prefix) => [
  select(`${prefix}1`, 'Auth'),
  select(`${prefix}2`, 'Feed'),
  select(`${prefix}3`, 'Upload'),
  select(`${prefix}4`, 'Notifications'),
  select(`${prefix}5`, 'Moderation'),
  select(`${prefix}6`, 'Settings'),
];

const O = {
  // Docs
  trackUi: 'e1000001-0000-4000-8000-000000000001',
  trackManual: 'e1000001-0000-4000-8000-000000000002',
  trackDataPrep: 'e1000001-0000-4000-8000-000000000003',
  docsProjOzone: 'e1000002-0000-4000-8000-000000000001',
  docsProjOcare: 'e1000002-0000-4000-8000-000000000002',
  docsProjOchat: 'e1000002-0000-4000-8000-000000000003',
  docsProjOtalk: 'e1000002-0000-4000-8000-000000000004',
  docsProjOcgt: 'e1000002-0000-4000-8000-000000000005',
  docsProjOtrack: 'e1000002-0000-4000-8000-000000000006',
  docsFeatAuth: 'e1000003-0000-4000-8000-000000000001',
  docsFeatFeed: 'e1000003-0000-4000-8000-000000000002',
  docsFeatUpload: 'e1000003-0000-4000-8000-000000000003',
  docsFeatNotif: 'e1000003-0000-4000-8000-000000000004',
  docsFeatMod: 'e1000003-0000-4000-8000-000000000005',
  docsFeatSettings: 'e1000003-0000-4000-8000-000000000006',
  docsNotStarted: 'e1000004-0000-4000-8000-000000000001',
  docsInProgress: 'e1000004-0000-4000-8000-000000000002',
  docsDone: 'e1000004-0000-4000-8000-000000000003',

  // Bugs
  bugCrit: 'e2000001-0000-4000-8000-000000000001',
  bugHigh: 'e2000001-0000-4000-8000-000000000002',
  bugMed: 'e2000001-0000-4000-8000-000000000003',
  bugLow: 'e2000001-0000-4000-8000-000000000004',
  bugNotStarted: 'e2000002-0000-4000-8000-000000000001',
  bugInProgress: 'e2000002-0000-4000-8000-000000000002',
  bugToVerify: 'e2000002-0000-4000-8000-000000000003',
  bugDone: 'e2000002-0000-4000-8000-000000000004',
  bugProjOzone: 'e2000003-0000-4000-8000-000000000001',
  bugProjOcare: 'e2000003-0000-4000-8000-000000000002',
  bugProjOchat: 'e2000003-0000-4000-8000-000000000003',
  bugProjOtalk: 'e2000003-0000-4000-8000-000000000004',
  bugProjOcgt: 'e2000003-0000-4000-8000-000000000005',
  bugProjOtrack: 'e2000003-0000-4000-8000-000000000006',
  bugFeatAuth: 'e2000004-0000-4000-8000-000000000001',
  bugFeatFeed: 'e2000004-0000-4000-8000-000000000002',
  bugFeatUpload: 'e2000004-0000-4000-8000-000000000003',
  bugFeatNotif: 'e2000004-0000-4000-8000-000000000004',
  bugFeatMod: 'e2000004-0000-4000-8000-000000000005',
  bugFeatSettings: 'e2000004-0000-4000-8000-000000000006',

  // Tests
  testProjOzone: 'e3000001-0000-4000-8000-000000000001',
  testProjOcare: 'e3000001-0000-4000-8000-000000000002',
  testProjOchat: 'e3000001-0000-4000-8000-000000000003',
  testProjOtalk: 'e3000001-0000-4000-8000-000000000004',
  testProjOcgt: 'e3000001-0000-4000-8000-000000000005',
  testProjOtrack: 'e3000001-0000-4000-8000-000000000006',
  testModUi: 'e3000002-0000-4000-8000-000000000001',
  testModApi: 'e3000002-0000-4000-8000-000000000002',
  testModData: 'e3000002-0000-4000-8000-000000000003',
  testModDocs: 'e3000002-0000-4000-8000-000000000004',
  testFeatAuth: 'e3000003-0000-4000-8000-000000000001',
  testFeatFeed: 'e3000003-0000-4000-8000-000000000002',
  testFeatUpload: 'e3000003-0000-4000-8000-000000000003',
  testFeatNotif: 'e3000003-0000-4000-8000-000000000004',
  testFeatMod: 'e3000003-0000-4000-8000-000000000005',
  testFeatSettings: 'e3000003-0000-4000-8000-000000000006',
  testPlatWeb: 'e3000004-0000-4000-8000-000000000001',
  testPlatIos: 'e3000004-0000-4000-8000-000000000002',
  testPlatAndroid: 'e3000004-0000-4000-8000-000000000003',
  testPlatAdmin: 'e3000004-0000-4000-8000-000000000004',
  testNotStarted: 'e3000005-0000-4000-8000-000000000001',
  testInProgress: 'e3000005-0000-4000-8000-000000000002',
  testDone: 'e3000005-0000-4000-8000-000000000003',
  testHigh: 'e3000006-0000-4000-8000-000000000001',
  testMed: 'e3000006-0000-4000-8000-000000000002',
  testLow: 'e3000006-0000-4000-8000-000000000003',

  // Test Runs
  runProjOzone: 'e4000001-0000-4000-8000-000000000001',
  runProjOcare: 'e4000001-0000-4000-8000-000000000002',
  runProjOchat: 'e4000001-0000-4000-8000-000000000003',
  runProjOtalk: 'e4000001-0000-4000-8000-000000000004',
  runProjOcgt: 'e4000001-0000-4000-8000-000000000005',
  runProjOtrack: 'e4000001-0000-4000-8000-000000000006',
};

const databases = [
  {
    format: 'nodus-database',
    version: 1,
    id: D.docs,
    name: 'Documentation & UI Checklist',
    properties: [
      { id: P.docsTrack, name: 'Track', type: 'select', options: [select(O.trackUi, 'UI Check'), select(O.trackManual, 'User Manual'), select(O.trackDataPrep, 'Data Set Prep')] },
      { id: P.docsProject, name: 'Project Tag', type: 'select', options: projectOptions('e1000002-0000-4000-8000-00000000000') },
      { id: P.docsFeature, name: 'Feature', type: 'select', options: featureOptions('e1000003-0000-4000-8000-00000000000') },
      { id: P.docsStatus, name: 'Status', type: 'select', options: [select(O.docsNotStarted, 'Not started'), select(O.docsInProgress, 'In progress'), select(O.docsDone, 'Done')] },
      { id: P.docsOwner, name: 'Owner', type: 'text' },
      { id: P.docsVersion, name: 'Version', type: 'text' },
    ],
  },
  {
    format: 'nodus-database',
    version: 2,
    id: D.bugs,
    name: 'Bug Tracker',
    properties: [
      { id: P.bugId, name: 'Bug ID', type: 'text', autoId: { prefix: 'BUG-', padLength: 3 } },
      { id: P.bugSeverity, name: 'Severity', type: 'select', options: [select(O.bugCrit, 'Critical'), select(O.bugHigh, 'High'), select(O.bugMed, 'Medium'), select(O.bugLow, 'Low')] },
      { id: P.bugStatus, name: 'Status', type: 'select', options: [select(O.bugNotStarted, 'Not started'), select(O.bugInProgress, 'In progress'), select(O.bugToVerify, 'To Verify/Test'), select(O.bugDone, 'Done')] },
      { id: P.bugProject, name: 'Project Tag', type: 'select', options: projectOptions('e2000003-0000-4000-8000-00000000000') },
      { id: P.bugFeature, name: 'Feature', type: 'select', options: featureOptions('e2000004-0000-4000-8000-00000000000') },
      { id: P.bugVersion, name: 'Version', type: 'text' },
      { id: P.bugReported, name: 'Reported', type: 'date' },
      { id: P.bugOwner, name: 'Assignee', type: 'text' },
      { id: P.bugTestCase, name: 'Test Case', type: 'relation', relation: { databaseId: D.tests, cardinality: 'one' } },
    ],
  },
  {
    format: 'nodus-database',
    version: 2,
    id: D.tests,
    name: 'Test Case Repository',
    properties: [
      { id: P.testId, name: 'Test ID', type: 'text', autoId: { prefix: 'TC-', padLength: 3 } },
      { id: P.testProject, name: 'Project Tag', type: 'select', options: projectOptions('e3000001-0000-4000-8000-00000000000') },
      { id: P.testModule, name: 'Module', type: 'select', options: [select(O.testModUi, 'UI Check'), select(O.testModApi, 'API'), select(O.testModData, 'Data Testing'), select(O.testModDocs, 'Documentation')] },
      { id: P.testFeature, name: 'Feature', type: 'select', options: featureOptions('e3000003-0000-4000-8000-00000000000') },
      { id: P.testPlatform, name: 'Platform', type: 'select', options: [select(O.testPlatWeb, 'Web'), select(O.testPlatIos, 'iOS'), select(O.testPlatAndroid, 'Android'), select(O.testPlatAdmin, 'Admin')] },
      { id: P.testStatus, name: 'Status', type: 'select', options: [select(O.testNotStarted, 'Not started'), select(O.testInProgress, 'In progress'), select(O.testDone, 'Done')] },
      { id: P.testPriority, name: 'Priority', type: 'select', options: [select(O.testHigh, 'High'), select(O.testMed, 'Medium'), select(O.testLow, 'Low')] },
      { id: P.testBy, name: 'Test By', type: 'text' },
      { id: P.testActual, name: 'Actual Result', type: 'text' },
      { id: P.testDate, name: 'Date Tested', type: 'date' },
      { id: P.testVersion, name: 'Version', type: 'text' },
      { id: P.testLinkedBugs, name: 'Linked Bugs', type: 'relation', relation: { databaseId: D.bugs, cardinality: 'many', reversePropertyId: P.bugTestCase } },
      { id: P.testBugCount, name: 'Bug Count', type: 'rollup', rollup: { relationPropertyId: P.testLinkedBugs, operation: 'count' } },
    ],
  },
  {
    format: 'nodus-database',
    version: 3,
    id: D.runs,
    name: 'Test Run Log',
    properties: [
      { id: P.runId, name: 'Run ID', type: 'text', autoId: { prefix: 'RUN-', padLength: 3 } },
      { id: P.runProject, name: 'Project Tag', type: 'select', options: projectOptions('e4000001-0000-4000-8000-00000000000') },
      { id: P.runModule, name: 'Module Tested', type: 'text' },
      { id: P.runDate, name: 'Run Date', type: 'date' },
      { id: P.runTotal, name: 'Total', type: 'number' },
      { id: P.runPassed, name: 'Passed', type: 'number' },
      { id: P.runFailed, name: 'Failed', type: 'number' },
      { id: P.runBlocked, name: 'Blocked', type: 'number' },
      { id: P.runPassRate, name: 'Pass Rate %', type: 'formula', formula: { expression: `if(@{${P.runTotal}} > 0, round((@{${P.runPassed}} / @{${P.runTotal}}) * 100), 0)` } },
    ],
  },
];

// Master views — project hubs override filters inline inside `nodus-view` blocks
const views = [
  {
    format: 'nodus-database-view', version: 3, id: V.docsMaster, databaseId: D.docs, name: 'Master Docs & UI Checklist',
    type: 'table', settings: {}, sort: { propertyId: P.docsStatus, direction: 'asc' }, sorts: [{ propertyId: P.docsStatus, direction: 'asc' }],
    filters: [], visiblePropertyIds: [P.docsProject, P.docsTrack, P.docsFeature, P.docsStatus, P.docsOwner, P.docsVersion],
  },
  {
    format: 'nodus-database-view', version: 3, id: V.docsBoard, databaseId: D.docs, name: 'Docs & UI Board',
    type: 'kanban', settings: { groupPropertyId: P.docsStatus }, sort: { propertyId: 'title', direction: 'asc' }, sorts: [{ propertyId: 'title', direction: 'asc' }],
    filters: [], visiblePropertyIds: [P.docsProject, P.docsTrack, P.docsFeature, P.docsOwner],
  },
  {
    format: 'nodus-database-view', version: 3, id: V.bugsMaster, databaseId: D.bugs, name: 'Master Bug Tracker',
    type: 'table', settings: {}, sort: { propertyId: P.bugId, direction: 'asc' }, sorts: [{ propertyId: P.bugId, direction: 'asc' }],
    filters: [], visiblePropertyIds: [P.bugId, P.bugProject, P.bugSeverity, P.bugStatus, P.bugFeature, P.bugTestCase, P.bugVersion, P.bugReported],
  },
  {
    format: 'nodus-database-view', version: 3, id: V.bugsBoard, databaseId: D.bugs, name: 'Bug Triage Board',
    type: 'kanban', settings: { groupPropertyId: P.bugStatus }, sort: { propertyId: P.bugSeverity, direction: 'asc' }, sorts: [{ propertyId: P.bugSeverity, direction: 'asc' }],
    filters: [], visiblePropertyIds: [P.bugId, P.bugProject, P.bugSeverity, P.bugFeature, P.bugTestCase, P.bugVersion],
  },
  {
    format: 'nodus-database-view', version: 3, id: V.bugsGallery, databaseId: D.bugs, name: 'Bug Gallery',
    type: 'gallery', settings: {}, sort: { propertyId: P.bugReported, direction: 'desc' }, sorts: [{ propertyId: P.bugReported, direction: 'desc' }],
    filters: [], visiblePropertyIds: [P.bugId, P.bugProject, P.bugSeverity, P.bugStatus, P.bugFeature],
  },
  {
    format: 'nodus-database-view', version: 3, id: V.testsMaster, databaseId: D.tests, name: 'Master Test Cases',
    type: 'table', settings: {}, sort: { propertyId: P.testId, direction: 'asc' }, sorts: [{ propertyId: P.testId, direction: 'asc' }],
    filters: [], visiblePropertyIds: [P.testId, P.testProject, P.testFeature, P.testPlatform, P.testStatus, P.testPriority, P.testBy, P.testBugCount, P.testDate],
  },
  {
    format: 'nodus-database-view', version: 3, id: V.testsBoard, databaseId: D.tests, name: 'Test Execution Board',
    type: 'kanban', settings: { groupPropertyId: P.testStatus }, sort: { propertyId: P.testId, direction: 'asc' }, sorts: [{ propertyId: P.testId, direction: 'asc' }],
    filters: [], visiblePropertyIds: [P.testId, P.testProject, P.testFeature, P.testPriority, P.testBy, P.testBugCount],
  },
  {
    format: 'nodus-database-view', version: 3, id: V.testsList, databaseId: D.tests, name: 'Cases by Feature (List)',
    type: 'list', settings: { groupPropertyId: P.testFeature }, sort: { propertyId: P.testId, direction: 'asc' }, sorts: [{ propertyId: P.testId, direction: 'asc' }],
    filters: [], visiblePropertyIds: [P.testId, P.testProject, P.testStatus, P.testPriority, P.testBugCount],
  },
  {
    format: 'nodus-database-view', version: 3, id: V.testsGallery, databaseId: D.tests, name: 'Test Case Gallery',
    type: 'gallery', settings: {}, sort: { propertyId: P.testId, direction: 'asc' }, sorts: [{ propertyId: P.testId, direction: 'asc' }],
    filters: [], visiblePropertyIds: [P.testId, P.testProject, P.testFeature, P.testStatus, P.testBugCount],
  },
  {
    format: 'nodus-database-view', version: 3, id: V.testsCalendar, databaseId: D.tests, name: 'Test Schedule Calendar',
    type: 'calendar', settings: { startDatePropertyId: P.testDate }, sort: { propertyId: P.testDate, direction: 'asc' }, sorts: [{ propertyId: P.testDate, direction: 'asc' }],
    filters: [], visiblePropertyIds: [P.testId, P.testProject, P.testStatus, P.testPriority],
  },
  {
    format: 'nodus-database-view', version: 3, id: V.runsMaster, databaseId: D.runs, name: 'Master Test Run Log',
    type: 'table', settings: {}, sort: { propertyId: P.runDate, direction: 'desc' }, sorts: [{ propertyId: P.runDate, direction: 'desc' }],
    filters: [], visiblePropertyIds: [P.runId, P.runProject, P.runModule, P.runDate, P.runTotal, P.runPassed, P.runFailed, P.runBlocked, P.runPassRate],
  },
  {
    format: 'nodus-database-view', version: 3, id: V.runsCalendar, databaseId: D.runs, name: 'Run History Calendar',
    type: 'calendar', settings: { startDatePropertyId: P.runDate }, sort: { propertyId: P.runDate, direction: 'desc' }, sorts: [{ propertyId: P.runDate, direction: 'desc' }],
    filters: [], visiblePropertyIds: [P.runId, P.runProject, P.runModule, P.runPassRate],
  },
];

const T_IDS = {
  ozAuthSignOut: '40000001-0000-4000-8000-000000000001',
  ozAuth2fa: '40000001-0000-4000-8000-000000000002',
  ozFeedOffline: '40000001-0000-4000-8000-000000000003',
  ozUploadMedia: '40000001-0000-4000-8000-000000000004',
  ozNotifDeepLink: '40000001-0000-4000-8000-000000000005',
  ozModReportQueue: '40000001-0000-4000-8000-000000000006',
  ozModStrikeSync: '40000001-0000-4000-8000-000000000007',
  ozSettingsIpad: '40000001-0000-4000-8000-000000000008',
  ocareConsent: '40000001-0000-4000-8000-000000000009',
  ochatCallDrop: '40000001-0000-4000-8000-000000000010',
  otalkWaveform: '40000001-0000-4000-8000-000000000011',
  otrackScan: '40000001-0000-4000-8000-000000000012',
};

let extraNoteCounter = 1;
function nextNoteId() {
  return `50000001-0000-4000-8000-${String(extraNoteCounter++).padStart(12, '0')}`;
}

function yamlValue(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

function makeNote({ id = nextNoteId(), title, tags = [], body, databases = {}, createdAt = '2026-10-07T09:00:00Z', updatedAt = '2026-11-30T08:00:00Z' }) {
  const tagsBlock = tags.length > 0 ? `tags:\n${tags.map((tag) => `  - ${tag}`).join('\n')}\n` : '';
  const dbEntries = Object.entries(databases);
  const nodusData = dbEntries.length === 0 ? '' : `nodus_data:
  format: nodus-note-properties
  version: 1
  databases:
${dbEntries.map(([dbId, props]) => {
    const propLines = Object.entries(props).map(([propId, val]) => `      ${propId}: ${yamlValue(val)}`);
    return `    ${dbId}:\n${propLines.join('\n')}`;
  }).join('\n')}
`;
  return `---
title: ${JSON.stringify(title)}
${tagsBlock}nodus:
  version: 1
  id: ${id}
  createdAt: ${createdAt}
  updatedAt: ${updatedAt}
${nodusData}---

${body.trim()}
`;
}

const testCaseRows = [
  {
    id: T_IDS.ozAuthSignOut, file: "notes/OC Global Technology/Records/Test Cases/TC-001 Account clears on sign-out.md",
    title: 'Account info clears immediately after sign-out', testId: 'TC-001', project: O.testProjOzone,
    module: O.testModUi, feature: O.testFeatAuth, platform: O.testPlatWeb, status: O.testInProgress, priority: O.testHigh,
    by: 'Adam', actual: 'Cached header flashes old handle for 1s before clear.', date: '2026-11-24', version: 'v1.1.1',
  },
  {
    id: T_IDS.ozAuth2fa, file: "notes/OC Global Technology/Records/Test Cases/TC-002 Recovery rotation invalidates old codes.md",
    title: 'Recovery code rotation invalidates prior codes', testId: 'TC-002', project: O.testProjOzone,
    module: O.testModApi, feature: O.testFeatAuth, platform: O.testPlatWeb, status: O.testDone, priority: O.testHigh,
    by: 'Hafiz', actual: 'Superseded codes return HTTP 401.', date: '2026-11-25', version: 'v1.1.1',
  },
  {
    id: T_IDS.ozFeedOffline, file: "notes/OC Global Technology/Records/Test Cases/TC-003 Offline cache retains timeline.md",
    title: 'Offline cache retains last feed without crash', testId: 'TC-003', project: O.testProjOzone,
    module: O.testModData, feature: O.testFeatFeed, platform: O.testPlatAndroid, status: O.testDone, priority: O.testLow,
    by: 'Adam', actual: 'Read-only cached feed displays offline banner.', date: '2026-11-20', version: 'v1.1.1',
  },
  {
    id: T_IDS.ozUploadMedia, file: "notes/OC Global Technology/Records/Test Cases/TC-004 Upload validation and size bounds.md",
    title: 'Upload validates max payload size and alignment', testId: 'TC-004', project: O.testProjOzone,
    module: O.testModUi, feature: O.testFeatUpload, platform: O.testPlatWeb, status: O.testNotStarted, priority: O.testMed,
    by: 'QA Lead', actual: 'Pending v1.1.1 regression.', date: '2026-11-28', version: 'v1.1.1',
  },
  {
    id: T_IDS.ozNotifDeepLink, file: "notes/OC Global Technology/Records/Test Cases/TC-005 Android back exits deep link.md",
    title: 'Notification deep link Back action leaves cleanly', testId: 'TC-005', project: O.testProjOzone,
    module: O.testModUi, feature: O.testFeatNotif, platform: O.testPlatAndroid, status: O.testInProgress, priority: O.testHigh,
    by: 'Hafiz', actual: 'Back button reopens deep link instead of returning to feed.', date: '2026-11-25', version: 'v1.1.1',
  },
  {
    id: T_IDS.ozModReportQueue, file: "notes/OC Global Technology/Records/Test Cases/TC-006 User report enters operator queue.md",
    title: 'User-raised report reappears in operator moderation queue', testId: 'TC-006', project: O.testProjOzone,
    module: O.testModData, feature: O.testFeatMod, platform: O.testPlatAdmin, status: O.testInProgress, priority: O.testHigh,
    by: 'Adam', actual: 'Row appears on admin.ozone.test but reporter handle is null.', date: '2026-11-25', version: 'v1.1.1',
  },
  {
    id: T_IDS.ozModStrikeSync, file: "notes/OC Global Technology/Records/Test Cases/TC-007 Operator strike updates user settings.md",
    title: 'Operator strike status propagates to user settings', testId: 'TC-007', project: O.testProjOzone,
    module: O.testModData, feature: O.testFeatMod, platform: O.testPlatAdmin, status: O.testDone, priority: O.testHigh,
    by: 'Hafiz', actual: 'Strike badge syncs immediately on user refresh.', date: '2026-11-26', version: 'v1.1.1',
  },
  {
    id: T_IDS.ozSettingsIpad, file: "notes/OC Global Technology/Records/Test Cases/TC-008 iPad landscape menu bounds.md",
    title: 'iPad landscape settings overflow stays inside viewport', testId: 'TC-008', project: O.testProjOzone,
    module: O.testModUi, feature: O.testFeatSettings, platform: O.testPlatIos, status: O.testNotStarted, priority: O.testLow,
    by: 'Adam', actual: 'Scheduled for iPad retest.', date: '2026-11-29', version: 'v1.1.1',
  },
  {
    id: T_IDS.ocareConsent, file: "notes/OC Global Technology/Records/Test Cases/TC-009 OCare patient intake consent sync.md",
    title: "O'Care patient intake consent persists across clinic handoff", testId: 'TC-009', project: O.testProjOcare,
    module: O.testModData, feature: O.testFeatSettings, platform: O.testPlatWeb, status: O.testInProgress, priority: O.testHigh,
    by: 'QA Lead', actual: 'Consent timestamp lags on secondary practitioner tab.', date: '2026-11-24', version: 'v2.4.0',
  },
  {
    id: T_IDS.ochatCallDrop, file: "notes/OC Global Technology/Records/Test Cases/TC-010 OChat mobile reconnect on WiFi drop.md",
    title: "O'Chat mobile room reconnects cleanly on network switch", testId: 'TC-010', project: O.testProjOchat,
    module: O.testModUi, feature: O.testFeatNotif, platform: O.testPlatIos, status: O.testDone, priority: O.testHigh,
    by: 'Hafiz', actual: 'Socket recovers within 1.8s without duplicate messages.', date: '2026-11-23', version: 'v1.9.2',
  },
  {
    id: T_IDS.otalkWaveform, file: "notes/OC Global Technology/Records/Test Cases/TC-011 OTalk voice waveform scrub.md",
    title: 'OTalk voice note waveform scrub stays synced', testId: 'TC-011', project: O.testProjOtalk,
    module: O.testModUi, feature: O.testFeatFeed, platform: O.testPlatAndroid, status: O.testDone, priority: O.testMed,
    by: 'Adam', actual: 'Audio cursor tracks drag handle cleanly.', date: '2026-11-22', version: 'v1.3.0',
  },
  {
    id: T_IDS.otrackScan, file: "notes/OC Global Technology/Records/Test Cases/TC-012 OTrack barcode checkin flow.md",
    title: "O'Track check-in validates scanned badge ID", testId: 'TC-012', project: O.testProjOtrack,
    module: O.testModApi, feature: O.testFeatAuth, platform: O.testPlatAndroid, status: O.testNotStarted, priority: O.testMed,
    by: 'QA Lead', actual: 'Pending proposal prototype.', date: '2026-11-30', version: 'v0.1.0',
  },
];

const bugRows = [
  {
    file: "notes/OC Global Technology/Records/Bugs/BUG-001 Android Back reopens deep link.md",
    title: 'Android Back reopens notification deep link instead of exiting', bugId: 'BUG-001',
    severity: O.bugHigh, status: O.bugInProgress, project: O.bugProjOzone, feature: O.bugFeatNotif,
    version: 'v1.1.1', reported: '2026-11-25', owner: 'Mobile Dev', testCase: T_IDS.ozNotifDeepLink,
  },
  {
    file: "notes/OC Global Technology/Records/Bugs/BUG-002 Operator queue drops reporter handle.md",
    title: 'Operator moderation queue drops reporter handle on flagged comment', bugId: 'BUG-002',
    severity: O.bugHigh, status: O.bugNotStarted, project: O.bugProjOzone, feature: O.bugFeatMod,
    version: 'v1.1.1', reported: '2026-11-24', owner: 'Backend Dev', testCase: T_IDS.ozModReportQueue,
  },
  {
    file: "notes/OC Global Technology/Records/Bugs/BUG-003 Account handle flashes after sign-out.md",
    title: 'Account handle flashes for 1s after sign-out', bugId: 'BUG-003',
    severity: O.bugMed, status: O.bugToVerify, project: O.bugProjOzone, feature: O.bugFeatAuth,
    version: 'v1.1.1', reported: '2026-11-24', owner: 'Adam', testCase: T_IDS.ozAuthSignOut,
  },
  {
    file: "notes/OC Global Technology/Records/Bugs/BUG-004 iPad overflow menu clips in landscape.md",
    title: 'iPad overflow menu clips in landscape Settings', bugId: 'BUG-004',
    severity: O.bugLow, status: O.bugNotStarted, project: O.bugProjOzone, feature: O.bugFeatSettings,
    version: 'v1.1.1', reported: '2026-11-24', owner: 'Frontend Dev', testCase: T_IDS.ozSettingsIpad,
  },
  {
    file: "notes/OC Global Technology/Records/Bugs/BUG-005 OCare consent sync lags on switch.md",
    title: "O'Care secondary practitioner tab misses live consent update", bugId: 'BUG-005',
    severity: O.bugHigh, status: O.bugInProgress, project: O.bugProjOcare, feature: O.bugFeatSettings,
    version: 'v2.4.0', reported: '2026-11-24', owner: 'Web Dev', testCase: T_IDS.ocareConsent,
  },
  {
    file: "notes/OC Global Technology/Records/Bugs/BUG-006 OTalk voice note buffer glitch.md",
    title: 'OTalk long voice recording clips last 300ms on pause', bugId: 'BUG-006',
    severity: O.bugMed, status: O.bugDone, project: O.bugProjOtalk, feature: O.bugFeatFeed,
    version: 'v1.3.0', reported: '2026-11-20', owner: 'Hafiz', testCase: T_IDS.otalkWaveform,
  },
];

const docsRows = [
  { file: "notes/OC Global Technology/Records/Docs Checklist/DOC-001 Upload button gradient.md", title: 'Upload button gradient matches approved Figma spec', track: O.trackUi, project: O.docsProjOzone, feature: O.docsFeatUpload, status: O.docsNotStarted, owner: 'Adam', version: 'v1.1.1' },
  { file: "notes/OC Global Technology/Records/Docs Checklist/DOC-002 Tamil sign-out wrapping.md", title: 'Tamil sign-out button wraps without overflow', track: O.trackUi, project: O.docsProjOzone, feature: O.docsFeatAuth, status: O.docsInProgress, owner: 'Adam', version: 'v1.1.1' },
  { file: "notes/OC Global Technology/Records/Docs Checklist/DOC-003 Strike appeal handbook.md", title: 'Operator handbook covers strike appeal and reversal SLA', track: O.trackManual, project: O.docsProjOzone, feature: O.docsFeatMod, status: O.docsNotStarted, owner: 'QA Lead', version: 'v1.1.1' },
  { file: "notes/OC Global Technology/Records/Docs Checklist/DOC-004 OCare seed fixture reset.md", title: "O'Care clinic staging anonymization fixture verified", track: O.trackDataPrep, project: O.docsProjOcare, feature: O.docsFeatSettings, status: O.docsDone, owner: 'Hafiz', version: 'v2.4.0' },
  { file: "notes/OC Global Technology/Records/Docs Checklist/DOC-005 OChat P0 checklist guide.md", title: "O'Chat release sign-off manual published", track: O.trackManual, project: O.docsProjOchat, feature: O.docsFeatNotif, status: O.docsDone, owner: 'QA Lead', version: 'v1.9.2' },
];

const runRows = [
  { file: "notes/OC Global Technology/Records/Test Runs/RUN-001 OZone v1.1.1 Auth and Mod sweep.md", title: "O'Zone v1.1.1 — Auth & Moderation Sweep", runId: 'RUN-001', project: O.runProjOzone, module: 'Auth, Moderation', date: '2026-11-26', total: 40, passed: 34, failed: 4, blocked: 2 },
  { file: "notes/OC Global Technology/Records/Test Runs/RUN-002 OCare v2.4.0 clinic handoff run.md", title: "O'Care v2.4.0 — Clinic Handoff Regression", runId: 'RUN-002', project: O.runProjOcare, module: 'Settings, Consent', date: '2026-11-25', total: 25, passed: 22, failed: 2, blocked: 1 },
  { file: "notes/OC Global Technology/Records/Test Runs/RUN-003 OChat v1.9.2 mobile pass.md", title: "O'Chat v1.9.2 — Mobile Network & Push Pass", runId: 'RUN-003', project: O.runProjOchat, module: 'Notifications, Offline', date: '2026-11-23', total: 54, passed: 52, failed: 1, blocked: 1 },
  { file: "notes/OC Global Technology/Records/Test Runs/RUN-004 OTalk v1.3.0 audio regression.md", title: 'OTalk v1.3.0 — Voice Waveform Regression', runId: 'RUN-004', project: O.runProjOtalk, module: 'Feed, Audio', date: '2026-11-22', total: 30, passed: 29, failed: 1, blocked: 0 },
];

const homeBody = `# OC Global Technology — Engineering & QA Hub

Central intranet replacing scattered Notion copies with one shared relational workspace. Every project hub embeds the **4 shared databases** using inline \`filter:\` overrides instead of duplicate view files.

## Workspace Map

- [[QA Reporting Guide]] — ID, status, and required-field hygiene rules
- [[agent-conventions]] — 12 engineering rules for AI coding work
- [[Ozone Video Competition Proposal]] — active campaign & media brief

### Active Project Hubs
- [[Staging — Full Manual Test Checklist|O'Zone Staging Hub]] — web & admin staging verification (\`v1.1.1\`)
- [[O'Care Release Index|O'Care]] — release index & clinic staging tracks (\`v2.4.0\`)
- [[O'Chat Mobile QA Checklist|O'Chat]] — mobile P0/P1 smoke checklist (\`v1.9.2\`)
- [[OTalk QA Report|OTalk]] — analytical defect report & audio pass (\`v1.3.0\`)
- [[OC Global Tech QA Portal|OC Global Tech]] — org-wide shared DB overview
- [[O'Track Proposal|O'Track]] — multi-page architecture & spec tree

<details>
<summary>Internship Details & Security Policy</summary>

- Weekly report cadence: log every tested build in **Test Run Log** (\`RUN-XXX\`).
- Security hygiene: Wi-Fi passwords, staging OTP recovery codes, and demo credentials live exclusively in the team password vault — never inside notes.

</details>

## QA Cockpit Dashboard (All Projects)

### Recent Test Runs
\`\`\`nodus-view
database: ${D.runs}
view: ${V.runsMaster}
height: 240
\`\`\`

### Cross-Project Bug Board
\`\`\`nodus-view
database: ${D.bugs}
view: ${V.bugsBoard}
height: 360
\`\`\`
`;

const ozonePortalBody = `# Staging — Full Manual Test Checklist (O'Zone)

**Project:** OC Global Technology / O'Zone  
**Release under test:** \`v1.1.1\` · **Last updated:** \`2026-11-30\` · **Surfaces:** \`ozone.test\` & \`admin.ozone.test\`

> [!NOTE]
> Cross-domain rule: Any user-raised report on \`ozone.test\` must reappear in the operator queue on \`admin.ozone.test\`. Any operator strike issued on \`admin.ozone.test\` must immediately reflect in user settings on \`ozone.test\`.

## Part Index & Playbooks

- [[Part Index]] — scoped feature breakdown (\`Auth\`, \`Feed\`, \`Upload\`, \`Notifications\`, \`Moderation\`, \`Settings\`)
- [[Cross-Domain Test Playbook]] — actionable verification tasks
- [[Taxonomy & QA Rules]] — unified Feature taxonomy & reference attachments

<details>
<summary>Staging Account Policy (No Plaintext Secrets)</summary>

Tester credentials and recovery codes stay in the password manager. Never paste secrets into Markdown pages.

</details>

## 1. Documentation & UI Checklist (O'Zone)

\`\`\`nodus-view
database: ${D.docs}
view: ${V.docsMaster}
height: 220
filter: Project Tag = O'Zone
\`\`\`

## 2. Bug Tracker (O'Zone — linked to Test Case IDs)

\`\`\`nodus-view
database: ${D.bugs}
view: ${V.bugsMaster}
height: 260
filter: Project Tag = O'Zone
\`\`\`

## 3. Test Case Repository (O'Zone)

\`\`\`nodus-view
database: ${D.tests}
view: ${V.testsMaster}
height: 340
filter: Project Tag = O'Zone
\`\`\`

### O'Zone Execution Board (Kanban)

\`\`\`nodus-view
database: ${D.tests}
view: ${V.testsBoard}
height: 360
filter: Project Tag = O'Zone
\`\`\`

### O'Zone Run History

\`\`\`nodus-view
database: ${D.runs}
view: ${V.runsMaster}
height: 200
filter: Project Tag = O'Zone
\`\`\`
`;

const ocareBody = `# O'Care — Release Index & QA Hub

**Current Staging Release:** \`v2.4.0\` · **Environment:** \`staging.ocare.test\`

> [!NOTE]
> Demo clinic test logins live in **1Password -> O'Care Staging**. Never paste practitioner passwords in page notes.

## Release Track

| Version | Focus | Status | Notes |
| --- | --- | --- | --- |
| \`v2.4.0\` | Clinic intake & live consent sync | Active QA | Tracked in shared DBs below |
| \`v2.3.1\` | Prescription export PDF layout | Released | Verified cleanly |
| \`v2.3.0\` | Practitioner shift scheduler | Released | Closed |

## O'Care Test Cases

\`\`\`nodus-view
database: ${D.tests}
view: ${V.testsMaster}
height: 240
filter: Project Tag = O'Care
\`\`\`

## O'Care Bugs

\`\`\`nodus-view
database: ${D.bugs}
view: ${V.bugsMaster}
height: 220
filter: Project Tag = O'Care
\`\`\`
`;

const ochatBody = `# O'Chat — Mobile QA Checklist

> [!NOTE]
> Rule: An unticked box means **not tested**, not passed. Block release on any open P0 defect.

## P0 Smoke Checklist (iOS & Android)

- [x] Reconnect chat room cleanly when toggling Wi-Fi to LTE [scheduled:2026-11-23]
- [ ] Verify push notification opens target DM thread cleanly [scheduled:2026-12-01]

<details>
<summary>Auth & Onboarding Checks</summary>

- [x] OTP verification rate-limit banner renders clearly
- [ ] Session survives OS background sleep for 30 minutes

</details>

<details>
<summary>Messaging & Media Checks</summary>

- [x] Image upload compresses without EXIF GPS leakage
- [ ] Unread badge resets across all active tabs

</details>

## O'Chat Shared DB Views

\`\`\`nodus-view
database: ${D.tests}
view: ${V.testsMaster}
height: 240
filter: Project Tag = O'Chat
\`\`\`

\`\`\`nodus-view
database: ${D.runs}
view: ${V.runsMaster}
height: 200
filter: Project Tag = O'Chat
\`\`\`
`;

const otalkBody = `# OTalk — Analytical QA Report (v1.3.0)

**Verdict:** Conditional pass for internal staging; hold voice-pause clip defect if shipping studio recording mode.

## Evidence Summary

| Bucket | Item | Backing ID | Action |
| --- | --- | --- | --- |
| Confirmed fixed | Voice note scrub sync | \`TC-011\` | Verified on Android |
| Resolved bug | Long pause clips trailing 300ms | \`BUG-006\` | Closed in \`v1.3.0\` |
| Not tested | Low-battery iOS background audio | Pending device | Schedule next pass |

## OTalk DB Slices

\`\`\`nodus-view
database: ${D.tests}
view: ${V.testsMaster}
height: 220
filter: Project Tag = OTalk
\`\`\`

\`\`\`nodus-view
database: ${D.bugs}
view: ${V.bugsMaster}
height: 220
filter: Project Tag = OTalk
\`\`\`

\`\`\`nodus-view
database: ${D.runs}
view: ${V.runsMaster}
height: 200
filter: Project Tag = OTalk
\`\`\`
`;

const ocgtPortalBody = `# OC Global Tech — Org-Wide Shared Views

Every database below is explicitly labeled and points to master views across all projects (no anonymous bare embeds):

## 1. Test Case Repository (All Projects)
\`\`\`nodus-view
database: ${D.tests}
view: ${V.testsMaster}
height: 300
\`\`\`

## 2. Bug Tracker (All Projects)
\`\`\`nodus-view
database: ${D.bugs}
view: ${V.bugsMaster}
height: 260
\`\`\`

## 3. Documentation & UI Checklist
\`\`\`nodus-view
database: ${D.docs}
view: ${V.docsMaster}
height: 240
\`\`\`

## 4. Test Run Log
\`\`\`nodus-view
database: ${D.runs}
view: ${V.runsMaster}
height: 240
\`\`\`
`;

const otrackProposalBody = `${otrackProposalBaseBody}

## O'Track Test Cases
\`\`\`nodus-view
database: ${D.tests}
view: ${V.testsMaster}
height: 220
filter: Project Tag = O'Track
\`\`\`
`;

const qaGuideBody = `# QA Reporting Guide

1. **ID Generation:** Let Nodus \`autoId\` assign sequential \`TC-XXX\`, \`BUG-XXX\`, and \`RUN-XXX\` IDs automatically when adding rows.
2. **Bug ↔ Test Join:** Every new bug must link to its backing **Test Case** via the relation property (never prose-only text).
3. **Status Discipline:** \`To Verify/Test\` means a developer merged a fix and QA needs to re-test; keep it distinct from \`Not started\`.
4. **Required Metadata:** Fill \`Project Tag\`, \`Feature\`, \`Priority\`, \`Test By\`, \`Actual Result\`, and \`Date Tested\` whenever \`Status\` leaves \`Not started\`.
5. **View Hygiene:** Use \`filter: Project Tag = <Name>\` inside project hub \`nodus-view\` blocks rather than creating duplicate saved view files.

Back to [[Home]].
`;

const agentConventionsBody = `# Agent Conventions

12 working rules for AI coding agents on OC Global Technology repositories:

1. Read existing callers and contracts before writing code.
2. Never duplicate logic; extract shared helpers cleanly.
3. Preserve unrelated comments, schemas, and tests.
4. Keep UI changes grounded in the repository design system (\`shadcn/ui\` + Tailwind).
5. Run typecheck, unit tests, and build after final edits.
6. Never commit plaintext credentials, tokens, or recovery codes.
7. Isolate test runs to temporary directories; keep canonical vaults untouched.
8. Report only directly observed command results and file paths.
9. Keep database schemas portable (\`nodus_data\` frontmatter + JSON definitions).
10. Avoid circular module imports across UI chunks and backend services.
11. Keep functions focused with early returns and explicit error handling.
12. Verify mobile (390px) and desktop layouts whenever UI layout code changes.
`;

const competitionBody = `# Ozone Video Competition Proposal

Community video showcase proposal for \`O'Zone\` staging launch:

- Theme: Local creators sharing 60-second short-form stories.
- Moderation check: Every entry flows through [[Cross-Domain Test Playbook|moderation queue QA]] before publishing.
- Docs & assets tracked in [[Taxonomy & QA Rules]].
`;

const partIndexBody = `# Part Index — O'Zone Staging

| Part | Key Cases | Open Bugs | Surface |
| --- | --- | --- | --- |
| **Auth** | \`TC-001\`, \`TC-002\` | \`BUG-003\` (To Verify/Test) | \`ozone.test\` |
| **Feed** | \`TC-003\` | — | \`ozone.test\` |
| **Upload** | \`TC-004\` | — | \`ozone.test\` |
| **Notifications** | \`TC-005\` | \`BUG-001\` (High) | \`ozone.test\` |
| **Moderation** | \`TC-006\`, \`TC-007\` | \`BUG-002\` (High) | Cross-domain |
| **Settings** | \`TC-008\` | \`BUG-004\` (Low) | \`ozone.test\` |

Back to [[Staging — Full Manual Test Checklist]].
`;

const playbookBody = `# Cross-Domain Test Playbook

- [ ] Verify \`BUG-003\` sign-out handle reset on \`ozone.test\` [scheduled:2026-11-30]
- [ ] Re-run \`TC-006\` user report -> operator queue on \`admin.ozone.test\` [scheduled:2026-12-01]
- [ ] Confirm \`BUG-001\` Android deep-link Back stack fix [scheduled:2026-12-01]
- [x] Verify \`TC-007\` operator strike propagation back to user settings [scheduled:2026-11-26]
- [ ] Retest \`TC-008\` iPad landscape viewport check [scheduled:2026-12-02]

See [[Staging — Full Manual Test Checklist]] and [[Taxonomy & QA Rules]].
`;

const rulesBody = `# Taxonomy & QA Rules

1. **Shared Project & Feature Vocabulary:** All 4 databases share \`O'Zone\`, \`O'Care\`, \`O'Chat\`, \`OTalk\`, \`OC Global Tech\`, \`O'Track\` and features \`Auth\`, \`Feed\`, \`Upload\`, \`Notifications\`, \`Moderation\`, \`Settings\`.
2. **Bug ↔ Test Join:** Link every bug via \`Test Case\` relation so **Bug Count** rolls up automatically on **Test Case Repository**.
3. **Reference Attachments:**
   - [Project Brief PDF](../../../../attachments/8cf9a347-508a-4b14-8545-7648840cd77c-demo-project-brief.pdf)
   - [Meeting Notes DOCX](../../../../attachments/78dd9a51-2154-4d42-a023-2743e187c46b-demo-meeting-notes.docx)
`;

const noteFiles = [
  ['notes/OC Global Technology/Home.md', makeNote({ title: 'Home', tags: ['intranet', 'hub'], body: homeBody })],
  ['notes/OC Global Technology/QA Reporting Guide.md', makeNote({ title: 'QA Reporting Guide', tags: ['qa', 'guide'], body: qaGuideBody })],
  ['notes/OC Global Technology/agent-conventions.md', makeNote({ title: 'agent-conventions', tags: ['engineering', 'conventions'], body: agentConventionsBody })],
  ['notes/OC Global Technology/Ozone Video Competition Proposal.md', makeNote({ title: 'Ozone Video Competition Proposal', tags: ['proposal', 'ozone'], body: competitionBody })],
  ["notes/OC Global Technology/Projects/O'Zone/Staging — Full Manual Test Checklist.md", makeNote({ title: 'Staging — Full Manual Test Checklist', tags: ['ozone', 'staging', 'qa'], body: ozonePortalBody })],
  ["notes/OC Global Technology/Projects/O'Zone/Part Index.md", makeNote({ title: 'Part Index', tags: ['ozone', 'qa'], body: partIndexBody })],
  ["notes/OC Global Technology/Projects/O'Zone/Cross-Domain Test Playbook.md", makeNote({ title: 'Cross-Domain Test Playbook', tags: ['ozone', 'playbook'], body: playbookBody })],
  ["notes/OC Global Technology/Projects/O'Zone/Taxonomy & QA Rules.md", makeNote({ title: 'Taxonomy & QA Rules', tags: ['ozone', 'taxonomy'], body: rulesBody })],
  ["notes/OC Global Technology/Projects/O'Care/O'Care Release Index.md", makeNote({ title: "O'Care Release Index", tags: ['ocare', 'release'], body: ocareBody })],
  ["notes/OC Global Technology/Projects/O'Chat/O'Chat Mobile QA Checklist.md", makeNote({ title: "O'Chat Mobile QA Checklist", tags: ['ochat', 'mobile', 'qa'], body: ochatBody })],
  ['notes/OC Global Technology/Projects/OTalk/OTalk QA Report.md', makeNote({ title: 'OTalk QA Report', tags: ['otalk', 'qa', 'report'], body: otalkBody })],
  ['notes/OC Global Technology/Projects/OC Global Tech/OC Global Tech QA Portal.md', makeNote({ title: 'OC Global Tech QA Portal', tags: ['ocgt', 'qa'], body: ocgtPortalBody })],
  ["notes/OC Global Technology/Projects/O'Track/O'Track Proposal.md", makeNote({ title: "O'Track Proposal", tags: ['otrack', 'spec'], body: otrackProposalBody })],
  ...otrackSubpages.map((sub) => [
    sub.path,
    makeNote({ title: sub.title, tags: ['otrack', 'spec'], body: sub.body }),
  ]),
  ...testCaseRows.map((row) => [
    row.file,
    makeNote({
      id: row.id,
      title: row.title,
      tags: ['test-case', 'qa'],
      body: `# ${row.testId} — ${row.title}\n\n**Actual Result:** ${row.actual}`,
      databases: {
        [D.tests]: {
          [P.testId]: row.testId,
          [P.testProject]: row.project,
          [P.testModule]: row.module,
          [P.testFeature]: row.feature,
          [P.testPlatform]: row.platform,
          [P.testStatus]: row.status,
          [P.testPriority]: row.priority,
          [P.testBy]: row.by,
          [P.testActual]: row.actual,
          [P.testDate]: row.date,
          [P.testVersion]: row.version,
        },
      },
    }),
  ]),
  ...bugRows.map((row) => [
    row.file,
    makeNote({
      title: row.title,
      tags: ['bug', 'staging'],
      body: `# ${row.bugId} — ${row.title}\n\nLinked via **Test Case** relation.`,
      databases: {
        [D.bugs]: {
          [P.bugId]: row.bugId,
          [P.bugSeverity]: row.severity,
          [P.bugStatus]: row.status,
          [P.bugProject]: row.project,
          [P.bugFeature]: row.feature,
          [P.bugVersion]: row.version,
          [P.bugReported]: row.reported,
          [P.bugOwner]: row.owner,
          [P.bugTestCase]: row.testCase,
        },
      },
    }),
  ]),
  ...docsRows.map((row) => [
    row.file,
    makeNote({
      title: row.title,
      tags: ['docs-ui', 'qa'],
      body: `# ${row.title}\n\nTracked in **Documentation & UI Checklist**.`,
      databases: {
        [D.docs]: {
          [P.docsTrack]: row.track,
          [P.docsProject]: row.project,
          [P.docsFeature]: row.feature,
          [P.docsStatus]: row.status,
          [P.docsOwner]: row.owner,
          [P.docsVersion]: row.version,
        },
      },
    }),
  ]),
  ...runRows.map((row) => [
    row.file,
    makeNote({
      title: row.title,
      tags: ['test-run', 'qa'],
      body: `# ${row.runId} — ${row.title}\n\nLogged ${row.passed}/${row.total} passed on ${row.date}.`,
      databases: {
        [D.runs]: {
          [P.runId]: row.runId,
          [P.runProject]: row.project,
          [P.runModule]: row.module,
          [P.runDate]: row.date,
          [P.runTotal]: row.total,
          [P.runPassed]: row.passed,
          [P.runFailed]: row.failed,
          [P.runBlocked]: row.blocked,
        },
      },
    }),
  ]),
];

const targetOtrackAssetsDir = join(target, 'notes', 'OC Global Technology', 'Projects', "O'Track", 'assets');
let stagedAssetsDir = null;
try {
  await access(repoOtrackAssetsDir);
  stagedAssetsDir = await mkdtemp(join(tmpdir(), 'nodus-otrack-assets-'));
  await cp(repoOtrackAssetsDir, stagedAssetsDir, { recursive: true });
} catch {
  // No existing O'Track assets directory to preserve.
}

if (force) {
  await rm(join(target, 'notes', 'Demo Workspace'), { recursive: true, force: true });
  await rm(join(target, 'notes', "O'Zone"), { recursive: true, force: true });
  await rm(join(target, 'notes', 'OC Global Technology'), { recursive: true, force: true });
  await rm(join(target, 'databases'), { recursive: true, force: true });
  await rm(join(target, 'database-views'), { recursive: true, force: true });
}

if (stagedAssetsDir !== null) {
  await mkdir(targetOtrackAssetsDir, { recursive: true });
  await cp(stagedAssetsDir, targetOtrackAssetsDir, { recursive: true });
  await rm(stagedAssetsDir, { recursive: true, force: true });
}

await mkdir(join(target, 'databases'), { recursive: true });
for (const database of databases) {
  await writeFile(join(target, 'databases', `${database.id}.json`), `${JSON.stringify(database, null, 2)}\n`);
}
for (const view of views) {
  await mkdir(join(target, 'database-views', view.databaseId), { recursive: true });
  await writeFile(join(target, 'database-views', view.databaseId, `${view.id}.json`), `${JSON.stringify(view, null, 2)}\n`);
}
for (const [relativePath, content] of noteFiles) {
  const absolute = join(target, relativePath);
  await mkdir(join(absolute, '..'), { recursive: true });
  await writeFile(absolute, content);
}

console.log(`Seeded OC Global Technology QA workspace at ${target}`);
console.log(`  home: notes/OC Global Technology/Home.md`);
console.log(`  databases: ${databases.length}, master views: ${views.length}, notes: ${noteFiles.length}`);
