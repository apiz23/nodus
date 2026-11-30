# Windows development handoff

Status: development verification on macOS/APFS x64 and Windows/NTFS x64. Full
Windows platform acceptance remains open. Keep Phase 12 execution unchanged.
No Tauri/Electron work is authorized until core completion gates pass.

Manual acceptance items live in
[`docs/development/windows-qualification.md`](development/windows-qualification.md);
none of them have been executed yet.

## Environment

Use a local fixed NTFS drive, outside OneDrive/Dropbox or network shares. Use a
short path such as C:\\src\\nodus; preserve vaults separately from test fixtures.
Install Node 24.22.2 x64 (the currently tested macOS version; node-gyp 13 requires
Node ^24.15.0 or another supported major). package.json's >=24.0.0 declaration
is broader than this native build requirement; do not interpret it as qualification.
Use pnpm 11.9.0 from packageManager via Corepack 0.36.0, Python 3.12+ supported
by node-gyp, and Visual Studio 2022 Build Tools with Desktop development with C++,
MSVC x64/x86 tools and a Windows SDK. Match compiler architecture to Node.

The UI host requires Node's built-in `node:sqlite`, so Node 22 fails at startup
with `ERR_UNKNOWN_BUILTIN_MODULE`. Node 26.13.0 x64 was measured working for
typecheck, production build, dev server and the Vitest suite. `pnpm dev`,
`pnpm preview`, `pnpm test` and `pnpm test:executor-lock` run
`scripts/check-node.mjs` first and exit with a version message before starting.
Check `node -v` before every run; version managers such as fnm can leave a stale
22.x shim first on `PATH` (`fnm exec --using=v26.13.0 -- <command>`).

Follow the official [node-gyp Windows prerequisites](https://github.com/nodejs/node-gyp#on-windows).
The [LockFileEx contract](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-lockfileex)
permits byte-range locking beyond EOF and releases locks on process termination;
release timing still requires tests rather than a fixed-delay assumption.

## Clean clone and commands (PowerShell)

Only clone after the requested branch/commits have been published. Local ignored
state and preservation snapshots do not travel through Git. Do not copy macOS
node_modules, dist, or native binaries.

```powershell
node --version
node -p "process.platform + ' ' + process.arch"
py -3 --version
corepack --version
corepack pnpm --version  # must resolve 11.9.0 for this repository
Get-Volume | Select-Object DriveLetter, FileSystem, DriveType
corepack pnpm install --frozen-lockfile
corepack pnpm exec playwright install chromium
corepack pnpm run test:executor-lock
corepack pnpm run typecheck
corepack pnpm run build
corepack pnpm exec vitest run --maxWorkers=1
node scripts/browser-smoke.mjs
node scripts/conflict-ui-smoke.mjs
node scripts/combined-conflicts-navigation-smoke.mjs
node scripts/connections-sheet-smoke.mjs
node scripts/phase32-mobile-smoke.mjs
node scripts/search-smoke.mjs
node scripts/workspace-customization-smoke.mjs
node scripts/database-views-smoke.mjs
node scripts/landing-visual-smoke.mjs
git diff --check
git status --short
```

If Corepack is absent, install the approved Corepack version separately before
running these commands. If Python autodetection fails, set npm_config_python to
an actual verified python.exe path. Do not weaken tests to obtain a pass.

## Mandatory native qualification

Build and run on native Windows/NTFS x64, not WSL. Record OS, Node, compiler,
Python, architecture, drive type, filesystem and exact command outcomes. Require:
independent process contention, termination/reacquisition, noninheritance, duplicate
release, lifecycle/drain behavior, native identity and cleanup diagnostics,
file/directory replacement denial, junctions/reparse points, hard links, volume
identity, Unicode/long paths, case aliases, ACL/ownership and unsupported storage.
Use isolated fixtures, never production vaults. Verify native closure after errors
with process/handle evidence; simulated reporting alone does not qualify this.

The native addon built on a fixed NTFS drive with Node 26.13.0 x64,
Python 3.13.14, pnpm 11.9.0 and Visual Studio 2026 Build Tools. The focused
executor suite passed 29 tests and skipped four POSIX-specific cases. It
verified hard-link rejection and checked that a vault directory can be renamed
again after the lease releases its handles.

Current blockers include defining and verifying the Windows ACL ownership policy.
The POSIX chmod assertions are skipped on Windows and convey no ACL coverage.
F4/H2 scopes and Phase 31B.2 remain unapproved for implementation.

## Compatibility and release limits

Test drive letters, UNC rejection/unsupported diagnostics, separators, case-insensitive
collisions, symlink privileges and read-only ACLs. Do not port POSIX mode assumptions
onto NTFS. Keep .nodus-vault-write.lock manual recovery unchanged. Test old backup
versions, portable import freshness/recovery, editor draft migration and conflict
flows before claiming general Windows readiness. Process-crash recovery is not
universal power-loss durability.

## Note-copy journal on Windows

Note-copy journaling (Phase 19) is unsupported on Windows and fails closed with
`UNSUPPORTED_PLATFORM` before any journal evidence is written. Its contract needs
a flush of directory entries after create/publish and POSIX permission bits that
prove journal records are private. On fixed NTFS, Node returns `EPERM` for
`FileHandle.sync()` on a directory and on a file reopened read-only, and reports
`0666` whatever mode is requested, so neither guarantee can be established. That
is why the journal's POSIX durability suites are skipped on Windows; they are not
weakened, and a Windows durability path remains unproven. Reading an existing
journal, including one copied from macOS, still works so unresolved evidence is
surfaced and still blocks import, restore and copy admission.

The plugin package-discovery fixture creates 2,001 files and needs more than
Vitest's 5s default timeout on NTFS; its test declares its own 60s bound.

### Transient rename rejection

Windows returns `EPERM`/`EACCES`/`EBUSY` when a replace-rename races any handle
still open on the target, including a brief virus-scanner or indexer hold. POSIX
permits that rename, so this only surfaced here: sync conflict flows failed
intermittently while writing `notes/original.md`. `writeFileAtomic` now retries
only on Windows and only for those three codes, for a bounded 1.55s budget, then
surfaces the original error. A lock that outlives the budget is still reported;
`test/storage-atomic-write.test.ts` covers both outcomes. This is a robustness
retry, not a durability change.

Vite build produces UI assets; it does not package the native addon or a production
Node host. build:executor-lock creates local .node binaries, including a test-only
binary which must never be distributed as the runtime addon. Production packaging,
signing/prebuild distribution, and any desktop host are later gates.
