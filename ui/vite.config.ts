import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { createLocalApiMiddleware } from '../src/ui-server/api.js';

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, '..');
const configuredVaultValue = process.env.NODUS_VAULT?.trim() || undefined;
const vaultPath = resolve(projectRoot, configuredVaultValue ?? 'vault');
const configuredVaultPath = configuredVaultValue === undefined
  ? undefined
  : resolve(projectRoot, configuredVaultValue);
function createLocalApi() {
  return createLocalApiMiddleware({
    vaultPath,
    defaultVaultPath: resolve(projectRoot, 'vault'),
    configuredVaultPath,
    preferencesPath: process.env.NODUS_PREFERENCES_PATH,
    interactiveStartup: true,
    autoSeedStarter: process.env.NODUS_NO_AUTO_SEED !== '1',
    watchSnapshots: true,
  });
}
const localUiOrigins = [
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
];

function localApiPlugin(): Plugin {
  return {
    name: 'nodus-local-api',
    configureServer(server) {
      const localApi = createLocalApi();
      server.middlewares.use(localApi);
      server.httpServer?.once('close', () => { void localApi.dispose(); });
    },
    configurePreviewServer(server) {
      const localApi = createLocalApi();
      server.middlewares.use(localApi);
      server.httpServer?.once('close', () => { void localApi.dispose(); });
    },
  };
}

export default defineConfig({
  root: here,
  plugins: [react(), tailwindcss(), localApiPlugin()],
  resolve: {
    alias: {
      '@': resolve(here, 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    cors: { origin: localUiOrigins },
    fs: {
      allow: [here, resolve(projectRoot, 'src'), resolve(projectRoot, 'node_modules')],
      deny: [
        // Preserve Vite's default secret-file exclusions when adding our own.
        '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
        // Apply regardless of where a vault or backup is placed, including in a source directory.
        '**/*.md', '**/databases/**', '**/database-views/**', '**/nodus-backup.json', '**/.nodus-tmp-*',
      ],
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  build: {
    outDir: resolve(projectRoot, 'dist'),
    emptyOutDir: true,
  },
});
