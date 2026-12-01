const MINIMUM_MAJOR = 24;
const major = Number(process.versions.node.split('.')[0]);

if (!Number.isInteger(major) || major < MINIMUM_MAJOR) {
  console.error(`Nodus requires Node.js ${MINIMUM_MAJOR} or newer; found ${process.versions.node}.`);
  console.error('Install Node 24 (for example with fnm or nvm) and retry. The UI host uses node:sqlite, and the vault lock relies on bigint file identity.');
  process.exit(1);
}
