# Windows manual qualification checklist

Status: **not executed**. This document is a checklist for manual Windows/NTFS
qualification. The automated Windows evidence is recorded in
[`windows-development.md`](../windows-development.md); no item below has been
performed or signed off. Do not claim Windows platform acceptance from the
automated suite alone.

Record for every run: OS build (`winver`), Node version, pnpm version, drive
letter, filesystem (`Get-Volume`), vault root path, and pass/fail with a
timestamp. Use a disposable vault on a fixed local NTFS drive. Never qualify
against a vault that holds only data — copy it first.

## 0. Environment preflight

- [ ] `node -v` reports 24 or newer (UI host needs `node:sqlite`; 22 fails).
- [ ] `corepack pnpm --version` reports 11.9.0.
- [ ] `git status --short` is clean except intended changes.
- [ ] `Get-Volume -DriveLetter <X> | Select FileSystem,DriveType` shows
      `NTFS` / `Fixed`.
- [ ] Vault root is not under OneDrive, Dropbox, a network share, or a
      subst/junction path.
- [ ] Native addon builds: `corepack pnpm run test:executor-lock`.
- [ ] App starts: `corepack pnpm run dev`, then load the printed URL.

## 1. Note lifecycle

For each item: perform, close the note, then read it again after an app restart.

- [ ] Create a note and confirm the Markdown file appears at the expected path
      with frontmatter intact.
- [ ] Edit body and title; save; confirm bytes on disk match the editor.
- [ ] Rename the title so the path changes; confirm exactly one file exists and
      no stale duplicate remains.
- [ ] Rename to a name differing only by case; confirm the app reports a
      conflict or resolves it consistently instead of creating two files.
- [ ] Move a note into another folder; confirm the old path is gone.
- [ ] Delete a note; confirm the file leaves the vault and the UI updates.
- [ ] Recreate a note at a previously deleted path; confirm it succeeds.

## 2. Save persistence

- [ ] Type, wait for autosave, kill the app process from Task Manager, restart,
      confirm the last saved text is present.
- [ ] Type and immediately close the app; confirm unsaved input is either
      saved or explicitly lost with no partial file.
- [ ] Save while a second process (editor, antivirus scan, backup tool) holds
      the file open; confirm the write eventually succeeds or reports a clear
      error rather than leaving a truncated file.
- [ ] Confirm no `.nodus-tmp-*` files remain after a normal session.

## 3. Sync conflict resolution

- [ ] Create the same note on two paired clients; confirm both conflict copies
      are visible and clearly labelled.
- [ ] Resolve with keep-local; confirm local bytes win and the conflict is
      cleared.
- [ ] Resolve with keep-remote; confirm remote bytes win.
- [ ] Resolve with merge; confirm merged bytes and that no conflicting copy is
      silently deleted.
- [ ] Resolve a conflict for a note that was also renamed; confirm path and
      content both settle.
- [ ] Disconnect the relay mid-resolution; confirm the operation fails visibly
      and retry succeeds without duplicate copies.

## 4. Vault reopen

- [ ] Close and reopen the vault; confirm notes, databases, views, and settings
      reload identically.
- [ ] Reopen after an unclean app kill; confirm recovery does not drop notes.
- [ ] Reopen a vault copied from macOS; confirm content loads and any
      unsupported evidence is reported, not ignored.
- [ ] Open a vault whose `.nodus-vault-write.lock` is stale; confirm the manual
      recovery instructions are followed and no silent deletion occurs.

## 5. External filesystem changes

- [ ] Add a `.md` file with valid Nodus frontmatter outside the app; confirm it
      appears.
- [ ] Edit a note outside the app; confirm the app picks up new bytes.
- [ ] Delete a note outside the app; confirm the app does not resurrect it.
- [ ] Replace a note file with a directory of the same name; confirm a clear
      error, no crash, and no data deletion.
- [ ] Add a file with invalid frontmatter; confirm it is reported as invalid
      and left untouched.

## 6. File watcher reliability

- [ ] Create 100 notes rapidly outside the app; confirm all appear without a
      manual refresh within a reasonable delay.
- [ ] Rename a folder containing notes outside the app; confirm the tree
      updates and note links still resolve.
- [ ] Leave the app idle 30 minutes, then modify a note externally; confirm the
      watcher still fires.
- [ ] Sleep and resume the machine, then modify a note; confirm the watcher
      recovers without restarting the app.

## 7. Attachments

- [ ] Import a PNG, a PDF, and a Word document; confirm each opens from the app.
- [ ] Import a file with spaces and Unicode in its name; confirm it opens.
- [ ] Delete an attachment referenced by a note; confirm the missing reference
      is reported rather than crashing the preview.
- [ ] Import a file larger than the documented preview limit; confirm a clear
      size error.

## 8. Search

- [ ] Search a term present in one note; confirm the correct hit.
- [ ] Search with Unicode and case differences; confirm matches.
- [ ] Search after editing a note; confirm the index reflects the new text.
- [ ] Search a vault with 1,000+ notes; confirm results appear without freezing
      the UI.

## 9. Recovery after interrupted operations

- [ ] Kill the app during a portable import; reopen and confirm the operation is
      either rolled back or reported as needing review, with no partial publish.
- [ ] Kill the app during a backup/restore; confirm the vault is unchanged or
      restored completely.
- [ ] Kill the app during a sync write; confirm the next start reports the
      interrupted state instead of silently continuing.
- [ ] Attempt note-copy confirmation; confirm Windows reports
      `UNSUPPORTED_PLATFORM` and writes nothing.
- [ ] Copy a journal containing unresolved evidence from macOS; confirm import,
      restore, and copy admission stay blocked and the evidence is listed.

## 10. Unicode filenames

- [ ] Create notes named with CJK, Arabic, emoji, and combining characters.
- [ ] Rename each note; confirm no duplicate or orphan file appears.
- [ ] Search and open each note by title.
- [ ] Confirm the export/backup archive preserves the names byte-for-byte.

## 11. Long paths

- [ ] Create a nested path beyond 260 characters; confirm create, edit, open,
      rename, and delete all work, or fail with a clear error.
- [ ] Restore a backup containing such a path.
- [ ] Confirm no silent fallback to a truncated name.

## 12. Vaults on another drive

- [ ] Open a vault on a second fixed NTFS volume; repeat note create/edit/delete.
- [ ] Open a vault on a removable drive; confirm behaviour and error reporting.
- [ ] Attempt a vault on a UNC path; confirm it is rejected with a clear
      diagnostic rather than partially working.
- [ ] Confirm drive letters changing after reconnect produce a clear error.

## 13. OneDrive and cloud-sync caveats

- [ ] Open a vault under OneDrive; confirm the app warns or blocks as designed.
- [ ] If allowed, confirm files-on-demand placeholders do not cause hangs,
      truncated reads, or spurious "corrupt" reports.
- [ ] Confirm OneDrive version history does not expose journal or lock files.

## 14. Native dependency installation

- [ ] On a clean machine, install Visual Studio Build Tools with the C++ workload
      and a Windows SDK, then `corepack pnpm install --frozen-lockfile`.
- [ ] Run `corepack pnpm run build:executor-lock`; confirm the `.node` binary is
      produced and the focused suite passes.
- [ ] Confirm a missing Python or compiler produces an actionable error.
- [ ] Confirm no test-only native binary is packaged as the runtime addon.

## Sign-off

| Area | Result | Evidence (log/screenshot path) | Date |
| --- | --- | --- | --- |
| Environment |  |  |  |
| Note lifecycle |  |  |  |
| Save persistence |  |  |  |
| Sync conflicts |  |  |  |
| Vault reopen |  |  |  |
| External changes |  |  |  |
| Watcher |  |  |  |
| Attachments |  |  |  |
| Search |  |  |  |
| Recovery |  |  |  |
| Unicode |  |  |  |
| Long paths |  |  |  |
| Other drive |  |  |  |
| OneDrive |  |  |  |
| Native install |  |  |  |

Until every row has evidence, Windows remains development-verified only, not
platform-accepted.
