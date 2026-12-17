import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { createLocalApiMiddleware, type LocalApiMiddleware } from '../src/ui-server/api.js';

export interface DesktopServerOptions {
  /** Absolute path to the built frontend directory (e.g. `dist`). */
  distDir: string;
  /** Default vault folder offered during onboarding or when no vault is saved. */
  defaultVaultPath: string;
  /** Explicit vault override (e.g. from `NODUS_VAULT`). */
  configuredVaultPath?: string;
  /** Optional custom preferences.json path (defaults to OS Application Support). */
  preferencesPath?: string;
  /** Whether empty interactive vaults auto-seed starter notes (default: true). */
  autoSeedStarter?: boolean;
  /** Native OS folder picker (wired to Electron's `dialog.showOpenDialog`). */
  folderPicker?: () => Promise<string | null>;
  /** Host to bind (defaults strictly to `127.0.0.1`). */
  host?: string;
  /** Port to bind (defaults to `0` for an ephemeral loopback port). */
  port?: number;
}

export interface DesktopServerHandle {
  readonly host: string;
  readonly port: number;
  readonly origin: string;
  readonly appUrl: string;
  stop(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function isInsideDirectory(rootDir: string, candidatePath: string): boolean {
  const normalizedRoot = resolve(rootDir);
  const normalizedCandidate = resolve(candidatePath);
  return (
    normalizedCandidate === normalizedRoot ||
    normalizedCandidate.startsWith(`${normalizedRoot}${sep}`)
  );
}

async function resolveStaticFile(distDir: string, pathname: string): Promise<string | null> {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  const relativePath = normalize(decodedPath).replace(/^[/\\]+/, '');
  if (relativePath === '' || relativePath.startsWith('..')) {
    return null;
  }

  const candidate = resolve(distDir, relativePath);
  if (!isInsideDirectory(distDir, candidate)) {
    return null;
  }

  try {
    const info = await stat(candidate);
    if (info.isFile()) return candidate;
  } catch {
    // Fall through to SPA index fallback.
  }
  return null;
}

async function serveFile(res: ServerResponse, filePath: string, headOnly: boolean): Promise<void> {
  const bytes = await readFile(filePath);
  const contentType = MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
  const cacheControl = filePath.includes(`${sep}assets${sep}`)
    ? 'public, max-age=31536000, immutable'
    : 'no-store';

  const headers: Record<string, string | number> = {
    'Content-Type': contentType,
    'Content-Length': bytes.length,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
  if (contentType.startsWith('text/html')) {
    headers['Content-Security-Policy'] =
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'";
  }

  res.writeHead(200, headers);
  res.end(headOnly ? undefined : bytes);
}

/**
 * Starts the in-process Nodus loopback HTTP server for Electron.
 * Reuses `createLocalApiMiddleware` directly (no separate backend process) and
 * serves the built frontend SPA from `distDir`.
 */
export async function startDesktopServer(options: DesktopServerOptions): Promise<DesktopServerHandle> {
  const distDir = resolve(options.distDir);
  const indexHtmlPath = join(distDir, 'index.html');
  try {
    const indexStat = await stat(indexHtmlPath);
    if (!indexStat.isFile()) {
      throw new Error(`Built UI entry is not a file: ${indexHtmlPath}`);
    }
  } catch (error) {
    throw new Error(
      `Built UI assets were not found at ${indexHtmlPath}. Run "pnpm build" before launching Electron.`,
      { cause: error },
    );
  }

  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 0;

  const localApi: LocalApiMiddleware = createLocalApiMiddleware({
    vaultPath: options.configuredVaultPath ?? options.defaultVaultPath,
    defaultVaultPath: options.defaultVaultPath,
    configuredVaultPath: options.configuredVaultPath,
    preferencesPath: options.preferencesPath,
    interactiveStartup: true,
    autoSeedStarter: options.autoSeedStarter ?? true,
    watchSnapshots: true,
    folderPicker: options.folderPicker,
  });

  const handleStaticRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end('Method Not Allowed');
      return;
    }

    const requestUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const staticFile = await resolveStaticFile(distDir, requestUrl.pathname);
    if (staticFile !== null) {
      await serveFile(res, staticFile, method === 'HEAD');
      return;
    }

    // Never serve SPA fallback for missing /api/* routes.
    if (requestUrl.pathname === '/api' || requestUrl.pathname.startsWith('/api/')) {
      res.writeHead(404, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'API route not found.' } }));
      return;
    }

    await serveFile(res, indexHtmlPath, method === 'HEAD');
  };

  const server: Server = createServer((req, res) => {
    localApi(req, res, (error?: unknown) => {
      if (error !== undefined) {
        if (!res.writableEnded) {
          res.writeHead(500, {
            'Content-Type': 'application/json; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error.' } }));
        }
        return;
      }

      void handleStaticRequest(req, res).catch(() => {
        if (!res.writableEnded) {
          res.writeHead(500, {
            'Content-Type': 'text/plain; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end('Failed to serve application assets.');
        }
      });
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (error: Error) => {
      server.off('listening', onListening);
      rejectListen(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolveListen();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(requestedPort, host);
  });

  const address = server.address();
  if (address === null || typeof address === 'string') {
    await localApi.dispose().catch(() => {});
    server.close();
    throw new Error('Failed to determine local desktop server port.');
  }

  const origin = `http://${host}:${address.port}`;
  const previousAllowedOrigins = process.env.NODUS_ALLOWED_ORIGINS;
  process.env.NODUS_ALLOWED_ORIGINS = origin;

  let stopPromise: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    if (stopPromise !== undefined) return stopPromise;
    stopPromise = (async () => {
      try {
        await localApi.dispose();
      } finally {
        if (previousAllowedOrigins === undefined) {
          delete process.env.NODUS_ALLOWED_ORIGINS;
        } else {
          process.env.NODUS_ALLOWED_ORIGINS = previousAllowedOrigins;
        }
        await new Promise<void>((resolveClose) => {
          server.close(() => resolveClose());
          server.closeAllConnections?.();
        });
      }
    })();
    return stopPromise;
  };

  return {
    host,
    port: address.port,
    origin,
    appUrl: `${origin}/app`,
    stop,
  };
}
