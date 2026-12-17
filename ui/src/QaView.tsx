import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowUpRight, Bug, FlaskConical, Loader2, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import type { UiDatabase, UiDatabaseRow, UiNote, UiNoteSummary, UiProperty } from '../../src/ui-server/dto';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { api, ApiError } from './api';
import {
  buildQaWorkspacePlan,
  countSelectRows,
  defaultBugBody,
  defaultTestCaseBody,
  findQaDatabases,
  findSelectOptionId,
} from './qaWorkspace';
import { SidebarToggle } from './SidebarToggle';

const NO_VALUE = '__none__';

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'The QA workspace request failed.';
}

function findProperty(database: UiDatabase, name: string): UiProperty | undefined {
  const target = name.trim().toLowerCase();
  return database.properties.find((property) => property.name.trim().toLowerCase() === target);
}

function firstSelectOptionId(property: UiProperty | undefined): string | null {
  if (property === undefined || property.type !== 'select') return null;
  return property.options?.[0]?.id ?? null;
}

function SelectPropertyField({
  id,
  label,
  property,
  value,
  onChange,
  disabled,
  optional = true,
}: {
  id: string;
  label: string;
  property: UiProperty | undefined;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  optional?: boolean;
}) {
  if (property === undefined || property.type !== 'select') return null;
  return (
    <div className="flex flex-col gap-1 text-xs font-medium">
      <label htmlFor={id}>{label}</label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full" aria-label={label}>
          <SelectValue placeholder={optional ? 'None' : 'Choose…'} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {optional ? <SelectItem value={NO_VALUE}>None</SelectItem> : null}
            {(property.options ?? []).map((option) => (
              <SelectItem key={option.id} value={option.id}>{option.name}</SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

export interface QaViewProps {
  vaultKey?: string;
  databases: readonly UiDatabase[];
  onOpenDatabase: (id: string) => void;
  onOpenNote: (id: string) => void;
  onVaultUpdated: () => Promise<void> | void;
  onNoteCreated?: (note: UiNoteSummary) => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
}

export function QaView({
  vaultKey,
  databases,
  onOpenDatabase,
  onOpenNote,
  onVaultUpdated,
  onNoteCreated,
  sidebarCollapsed,
  onToggleSidebar,
}: QaViewProps) {
  const { bugs, testCases } = useMemo(() => findQaDatabases(databases), [databases]);
  const configured = bugs !== null && testCases !== null;

  const [settingUp, setSettingUp] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [setupNotice, setSetupNotice] = useState<string | null>(null);

  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [testCaseCounts, setTestCaseCounts] = useState<Record<string, number> | null>(null);
  const [bugCounts, setBugCounts] = useState<Record<string, number> | null>(null);
  const [statsRevision, setStatsRevision] = useState(0);

  const [dialog, setDialog] = useState<'testCase' | 'bug' | null>(null);
  const [title, setTitle] = useState('');
  const [area, setArea] = useState('');
  const [priorityId, setPriorityId] = useState(NO_VALUE);
  const [severityId, setSeverityId] = useState(NO_VALUE);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastCreated, setLastCreated] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => {
    setTestCaseCounts(null);
    setBugCounts(null);
    setStatsError(null);
    if (bugs === null || testCases === null) {
      setStatsLoading(false);
      return;
    }
    let active = true;
    setStatsLoading(true);
    void Promise.all([
      api.databaseRows(testCases.id, testCases.contentHash),
      api.databaseRows(bugs.id, bugs.contentHash),
    ]).then(([testCaseRows, bugRows]) => {
      if (!active) return;
      setTestCaseCounts(countSelectRows(testCases, testCaseRows.rows));
      setBugCounts(countSelectRows(bugs, bugRows.rows));
    }).catch((error: unknown) => {
      if (active) setStatsError(messageOf(error));
    }).finally(() => {
      if (active) setStatsLoading(false);
    });
    return () => { active = false; };
  }, [bugs?.id, bugs?.contentHash, testCases?.id, testCases?.contentHash, statsRevision]);

  async function handleSetup(): Promise<void> {
    if (settingUp) return;
    setSettingUp(true);
    setSetupError(null);
    setSetupNotice(null);
    const plan = buildQaWorkspacePlan({ existingBugsId: bugs?.id });
    const viewErrors: string[] = [];
    try {
      if (bugs === null) {
        await api.createDatabase(plan.bugs.definition);
        for (const view of plan.bugs.views) {
          try { await api.createDatabaseView(view); }
          catch (error) { viewErrors.push(messageOf(error)); }
        }
      }
      if (testCases === null) {
        await api.createDatabase(plan.testCases.definition);
        for (const view of plan.testCases.views) {
          try { await api.createDatabaseView(view); }
          catch (error) { viewErrors.push(messageOf(error)); }
        }
      }
      await onVaultUpdated();
      setSetupNotice(
        viewErrors.length === 0
          ? 'QA workspace ready. Test Cases and Bugs are linked and ready to use.'
          : `QA workspace created, but some starter views could not be saved: ${viewErrors[0]}`,
      );
      setStatsRevision((value) => value + 1);
    } catch (error) {
      setSetupError(messageOf(error));
      await Promise.resolve(onVaultUpdated()).catch(() => undefined);
    } finally {
      setSettingUp(false);
    }
  }

  function openCreateDialog(kind: 'testCase' | 'bug'): void {
    const database = kind === 'testCase' ? testCases : bugs;
    setTitle('');
    setArea('');
    setFormError(null);
    setLastCreated(null);
    if (kind === 'testCase') {
      setPriorityId(NO_VALUE);
      setDialog('testCase');
    } else {
      const severity = database ? findProperty(database, 'severity') : undefined;
      setSeverityId(findSelectOptionId(severity, 'Medium') ?? NO_VALUE);
      setDialog('bug');
    }
  }

  async function attachRowProperties(
    database: UiDatabase,
    note: UiNote,
    entries: Array<{ property: UiProperty | undefined; value: string | null }>,
  ): Promise<void> {
    let hash = note.contentHash;
    let attached = false;
    for (const entry of entries) {
      if (entry.property === undefined || entry.value === null || entry.value === '') continue;
      const updated = await api.setNoteProperty(note.id, {
        databaseId: database.id,
        propertyId: entry.property.id,
        value: entry.value,
        baseHash: hash,
        confirmCreate: true,
      });
      hash = updated.contentHash;
      attached = true;
    }
    if (!attached) {
      const added = await api.addDatabaseNote(database.id, note.id, hash);
      void added;
    }
  }

  async function handleCreate(event: FormEvent): Promise<void> {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (cleanTitle === '' || creating || dialog === null) return;
    const database = dialog === 'testCase' ? testCases : bugs;
    if (database === null) return;
    setCreating(true);
    setFormError(null);
    let createdNote: UiNote | null = null;
    try {
      const statusProperty = findProperty(database, 'status');
      const defaultStatus = dialog === 'testCase'
        ? findSelectOptionId(statusProperty, 'Not run') ?? firstSelectOptionId(statusProperty)
        : findSelectOptionId(statusProperty, 'Open') ?? firstSelectOptionId(statusProperty);
      const areaProperty = findProperty(database, 'area');
      const cleanArea = area.trim();
      const entries = dialog === 'testCase'
        ? [
            { property: statusProperty, value: defaultStatus },
            { property: findProperty(database, 'priority'), value: priorityId === NO_VALUE ? null : priorityId },
            { property: areaProperty, value: cleanArea === '' ? null : cleanArea },
          ]
        : [
            { property: statusProperty, value: defaultStatus },
            { property: findProperty(database, 'severity'), value: severityId === NO_VALUE ? null : severityId },
            { property: areaProperty, value: cleanArea === '' ? null : cleanArea },
          ];
      const { note } = await api.createNote({
        title: cleanTitle,
        body: dialog === 'testCase' ? defaultTestCaseBody() : defaultBugBody(),
      });
      createdNote = note;
      await attachRowProperties(database, note, entries);
      setDialog(null);
      setLastCreated({ id: note.id, title: cleanTitle });
      onNoteCreated?.(note);
      await onVaultUpdated();
      setStatsRevision((value) => value + 1);
    } catch (error) {
      const base = messageOf(error);
      setFormError(createdNote === null
        ? base
        : `The note “${createdNote.title}” was created, but saving its properties failed: ${base}`);
      await Promise.resolve(onVaultUpdated()).catch(() => undefined);
    } finally {
      setCreating(false);
    }
  }

  const dialogDatabase = dialog === 'testCase' ? testCases : bugs;
  const priorityProperty = dialogDatabase ? findProperty(dialogDatabase, 'priority') : undefined;
  const severityProperty = dialogDatabase ? findProperty(dialogDatabase, 'severity') : undefined;

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-background" aria-label="QA">
      <header className="flex min-h-12 flex-wrap items-center gap-2 border-b px-4 py-2">
        <SidebarToggle collapsed={sidebarCollapsed} onToggle={onToggleSidebar} />
        <ShieldCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <h1 className="text-sm font-medium">QA</h1>
          <span className="truncate text-xs text-muted-foreground">
            {configured ? 'Test cases and bugs, linked and local' : 'Set up a lightweight QA workspace'}
          </span>
        </div>
        {configured ? (
          <Button type="button" variant="outline" size="sm" onClick={() => { setStatsRevision((value) => value + 1); }}>
            <RefreshCw data-icon="inline-start" />
            Refresh
          </Button>
        ) : null}
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-5 sm:px-6">
          {lastCreated !== null ? (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-success/30 bg-success/5 px-3 py-2 text-xs">
              <span>Created “{lastCreated.title}”.</span>
              <div className="flex items-center gap-2">
                <Button type="button" variant="link" size="xs" className="h-auto p-0" onClick={() => onOpenNote(lastCreated.id)}>
                  Open note
                  <ArrowUpRight data-icon="inline-end" />
                </Button>
                <Button type="button" variant="ghost" size="xs" className="h-auto p-0 text-muted-foreground" onClick={() => setLastCreated(null)}>
                  Dismiss
                </Button>
              </div>
            </div>
          ) : null}

          {setupError !== null ? (
            <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>{setupError}</span>
            </div>
          ) : null}
          {setupNotice !== null ? <p role="status" className="text-xs text-muted-foreground">{setupNotice}</p> : null}

          {!configured ? (
            <div className="rounded-lg border bg-card p-5">
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-md bg-muted/60 text-muted-foreground">
                  <ShieldCheck className="size-4" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-semibold">Set up your QA workspace</h2>
                  <p className="mt-1 max-w-[62ch] text-xs leading-relaxed text-muted-foreground">
                    One click creates two linked databases in this vault: <span className="font-medium text-foreground">Test Cases</span> and{' '}
                    <span className="font-medium text-foreground">Bugs</span>. Each record is a normal Markdown note with a pre-filled
                    template, plus Table and Board views for tracking results.
                  </p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <div className="rounded-md border bg-muted/20 px-3 py-2 text-xs">
                      <div className="flex items-center gap-2 font-medium"><FlaskConical className="size-3.5 text-muted-foreground" aria-hidden="true" />Test Cases</div>
                      <p className="mt-1 text-muted-foreground">Status · Priority · Area · Last run · Linked bug</p>
                    </div>
                    <div className="rounded-md border bg-muted/20 px-3 py-2 text-xs">
                      <div className="flex items-center gap-2 font-medium"><Bug className="size-3.5 text-muted-foreground" aria-hidden="true" />Bugs</div>
                      <p className="mt-1 text-muted-foreground">Status · Severity · Area</p>
                    </div>
                  </div>
                  {bugs !== null || testCases !== null ? (
                    <p className="mt-3 text-[11px] text-muted-foreground">
                      Existing {[bugs !== null ? 'Bugs' : null, testCases !== null ? 'Test Cases' : null].filter(Boolean).join(' and ')} will be kept and reused.
                    </p>
                  ) : null}
                  <Button type="button" size="sm" className="mt-4" disabled={settingUp} onClick={() => void handleSetup()}>
                    {settingUp ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <Plus data-icon="inline-start" />}
                    {settingUp ? 'Setting up…' : bugs !== null || testCases !== null ? 'Finish QA setup' : 'Set up QA workspace'}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {statsError !== null ? (
                <div role="alert" className="flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                  <AlertCircle className="size-3.5 shrink-0" />
                  <span>{statsError}</span>
                </div>
              ) : null}
              <div className="grid gap-3 md:grid-cols-2">
                <section className="rounded-lg border bg-card p-4" aria-label="Test Cases">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FlaskConical className="size-4 text-muted-foreground" aria-hidden="true" />
                      <h2 className="text-sm font-semibold">Test Cases</h2>
                    </div>
                    <Button type="button" variant="outline" size="xs" onClick={() => onOpenDatabase(testCases.id)}>
                      Open database
                    </Button>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">Checklist cases grouped by Status, with steps in each note.</p>
                  <div className="mt-3 flex min-h-7 flex-wrap items-center gap-1.5" aria-live="polite">
                    {statsLoading && testCaseCounts === null ? (
                      <Skeleton className="h-5 w-40" />
                    ) : testCaseCounts === null ? (
                      <span className="text-[11px] text-muted-foreground">Open the database to see its rows.</span>
                    ) : (
                      Object.entries(testCaseCounts).map(([label, count]) => (
                        <Badge key={label} variant={label.toLowerCase() === 'fail' && count > 0 ? 'destructive' : 'secondary'} className="h-5 px-1.5 text-[10px]">
                          {label}: {count}
                        </Badge>
                      ))
                    )}
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button type="button" size="sm" onClick={() => openCreateDialog('testCase')}>
                      <Plus data-icon="inline-start" />
                      New test case
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => onOpenDatabase(testCases.id)}>
                      View all
                    </Button>
                  </div>
                </section>

                <section className="rounded-lg border bg-card p-4" aria-label="Bugs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Bug className="size-4 text-muted-foreground" aria-hidden="true" />
                      <h2 className="text-sm font-semibold">Bugs</h2>
                    </div>
                    <Button type="button" variant="outline" size="xs" onClick={() => onOpenDatabase(bugs.id)}>
                      Open database
                    </Button>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">Track defects by Severity and Status; link them to a failing test case.</p>
                  <div className="mt-3 flex min-h-7 flex-wrap items-center gap-1.5" aria-live="polite">
                    {statsLoading && bugCounts === null ? (
                      <Skeleton className="h-5 w-40" />
                    ) : bugCounts === null ? (
                      <span className="text-[11px] text-muted-foreground">Open the database to see its rows.</span>
                    ) : (
                      Object.entries(bugCounts).map(([label, count]) => (
                        <Badge key={label} variant={label.toLowerCase() === 'critical' && count > 0 ? 'destructive' : 'secondary'} className="h-5 px-1.5 text-[10px]">
                          {label}: {count}
                        </Badge>
                      ))
                    )}
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button type="button" size="sm" onClick={() => openCreateDialog('bug')}>
                      <Plus data-icon="inline-start" />
                      New bug
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => onOpenDatabase(bugs.id)}>
                      View all
                    </Button>
                  </div>
                </section>
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Tip: open a test case note to fill in Steps and Expected result. Change Status in the database board or row to record Pass, Fail, or Blocked.
              </p>
            </>
          )}
        </div>
      </ScrollArea>

      <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open && !creating) setDialog(null); }}>
        <DialogContent showCloseButton={!creating}>
          <form onSubmit={(event) => void handleCreate(event)} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>{dialog === 'bug' ? 'New bug' : 'New test case'}</DialogTitle>
              <DialogDescription>
                {dialog === 'bug'
                  ? 'Creates a Markdown note with a bug report template and adds it to Bugs.'
                  : 'Creates a Markdown note with a test case template and adds it to Test Cases.'}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1 text-xs font-medium">
                <label htmlFor="qa-title">Title</label>
                <Input
                  id="qa-title"
                  autoFocus
                  value={title}
                  disabled={creating}
                  placeholder={dialog === 'bug' ? 'e.g. Save button loses draft after reload' : 'e.g. Login rejects invalid password'}
                  onChange={(event) => setTitle(event.currentTarget.value)}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {dialog === 'bug' ? (
                  <SelectPropertyField
                    id="qa-severity"
                    label="Severity"
                    property={severityProperty}
                    value={severityId}
                    onChange={setSeverityId}
                    disabled={creating}
                  />
                ) : (
                  <SelectPropertyField
                    id="qa-priority"
                    label="Priority"
                    property={priorityProperty}
                    value={priorityId}
                    onChange={setPriorityId}
                    disabled={creating}
                  />
                )}
                <div className="flex flex-col gap-1 text-xs font-medium">
                  <label htmlFor="qa-area">Area <span className="font-normal text-muted-foreground">(optional)</span></label>
                  <Input
                    id="qa-area"
                    value={area}
                    disabled={creating}
                    placeholder="e.g. Auth, Billing, Sync"
                    onChange={(event) => setArea(event.currentTarget.value)}
                  />
                </div>
              </div>
              {formError !== null ? <p role="alert" className="text-xs text-destructive">{formError}</p> : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={creating} onClick={() => setDialog(null)}>Cancel</Button>
              <Button type="submit" disabled={creating || title.trim() === ''}>
                {creating ? 'Creating…' : dialog === 'bug' ? 'Create bug' : 'Create test case'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
