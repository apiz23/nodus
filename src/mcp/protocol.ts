import type { Readable, Writable } from 'node:stream';

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'] as const;
export const DEFAULT_PROTOCOL_VERSION = '2024-11-05';

export type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result?: unknown;
  error?: JsonRpcErrorObject;
}

export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: McpToolAnnotations;
}

export interface McpToolCallResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export interface McpResourceDefinition {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpResourceTemplate {
  uriTemplate: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpResourceContent {
  uri: string;
  mimeType?: string;
  text: string;
}

export interface McpServerHandlers {
  listTools(): McpToolDefinition[] | Promise<McpToolDefinition[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<McpToolCallResult>;
  listResources?(): McpResourceDefinition[] | Promise<McpResourceDefinition[]>;
  listResourceTemplates?(): McpResourceTemplate[] | Promise<McpResourceTemplate[]>;
  readResource?(uri: string): Promise<McpResourceContent>;
}

export interface McpServerInfo {
  name: string;
  version: string;
}

export class JsonRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'JsonRpcError';
    this.code = code;
    this.data = data;
  }
}

export const JSON_RPC_ERRORS = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const;

export function formatToolSuccess(payload: unknown): McpToolCallResult {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  return { content: [{ type: 'text', text }] };
}

export function formatToolError(code: string, message: string, details?: Record<string, unknown>): McpToolCallResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            error: {
              code,
              message,
              ...(details ? { details } : {}),
            },
          },
          null,
          2,
        ),
      },
    ],
    isError: true,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function negotiateProtocolVersion(requested: unknown): string {
  if (typeof requested === 'string' && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)) {
    return requested;
  }
  return DEFAULT_PROTOCOL_VERSION;
}

/**
 * Stateless JSON-RPC 2.0 dispatcher implementing the MCP server surface:
 * `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list`,
 * `resources/templates/list`, and `resources/read`.
 */
export class McpProtocolDispatcher {
  private readonly info: McpServerInfo;
  private readonly handlers: McpServerHandlers;

  constructor(info: McpServerInfo, handlers: McpServerHandlers) {
    this.info = info;
    this.handlers = handlers;
  }

  /**
   * Handle one parsed JSON-RPC message. Returns `null` for notifications (no `id`).
   */
  async handleMessage(raw: unknown): Promise<JsonRpcResponse | null> {
    if (!isPlainObject(raw)) {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: JSON_RPC_ERRORS.INVALID_REQUEST, message: 'Request must be a JSON object.' },
      };
    }

    const hasId = Object.prototype.hasOwnProperty.call(raw, 'id');
    const rawId = raw.id;
    const id: JsonRpcId =
      typeof rawId === 'string' || typeof rawId === 'number' || rawId === null ? rawId : null;

    if (raw.jsonrpc !== '2.0' || typeof raw.method !== 'string' || raw.method.length === 0) {
      if (!hasId) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: JSON_RPC_ERRORS.INVALID_REQUEST, message: 'Invalid JSON-RPC 2.0 request.' },
      };
    }

    const params = raw.params === undefined ? {} : raw.params;
    if (!isPlainObject(params)) {
      if (!hasId) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: JSON_RPC_ERRORS.INVALID_PARAMS, message: 'Request params must be an object.' },
      };
    }

    // Notifications have no `id` and expect no response.
    if (!hasId) {
      return null;
    }

    try {
      const result = await this.dispatch(raw.method, params);
      return { jsonrpc: '2.0', id, result };
    } catch (error) {
      if (error instanceof JsonRpcError) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: error.code,
            message: error.message,
            ...(error.data !== undefined ? { data: error.data } : {}),
          },
        };
      }
      const message = error instanceof Error ? error.message : String(error);
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: JSON_RPC_ERRORS.INTERNAL_ERROR,
          message,
        },
      };
    }
  }

  private async dispatch(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case 'initialize': {
        const capabilities: Record<string, unknown> = {
          tools: {},
        };
        if (this.handlers.listResources || this.handlers.readResource) {
          capabilities.resources = {};
        }
        return {
          protocolVersion: negotiateProtocolVersion(params.protocolVersion),
          capabilities,
          serverInfo: {
            name: this.info.name,
            version: this.info.version,
          },
        };
      }

      case 'ping':
        return {};

      case 'tools/list': {
        const tools = await this.handlers.listTools();
        return { tools };
      }

      case 'tools/call': {
        const name = params.name;
        if (typeof name !== 'string' || name.trim() === '') {
          throw new JsonRpcError(JSON_RPC_ERRORS.INVALID_PARAMS, 'Tool call requires a non-empty string "name".');
        }
        const args = params.arguments === undefined ? {} : params.arguments;
        if (!isPlainObject(args)) {
          throw new JsonRpcError(JSON_RPC_ERRORS.INVALID_PARAMS, 'Tool call "arguments" must be an object.');
        }
        return await this.handlers.callTool(name, args);
      }

      case 'resources/list': {
        if (!this.handlers.listResources) {
          return { resources: [] };
        }
        const resources = await this.handlers.listResources();
        return { resources };
      }

      case 'resources/templates/list': {
        if (!this.handlers.listResourceTemplates) {
          return { resourceTemplates: [] };
        }
        const resourceTemplates = await this.handlers.listResourceTemplates();
        return { resourceTemplates };
      }

      case 'resources/read': {
        if (!this.handlers.readResource) {
          throw new JsonRpcError(JSON_RPC_ERRORS.METHOD_NOT_FOUND, 'Resources are not supported by this server.');
        }
        const uri = params.uri;
        if (typeof uri !== 'string' || uri.trim() === '') {
          throw new JsonRpcError(JSON_RPC_ERRORS.INVALID_PARAMS, 'Resource read requires a non-empty string "uri".');
        }
        const content = await this.handlers.readResource(uri);
        return { contents: [content] };
      }

      default:
        throw new JsonRpcError(JSON_RPC_ERRORS.METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  }
}

export interface StdioTransportHandle {
  /** Resolves after stdin ends and all in-flight requests have been flushed. */
  closed: Promise<void>;
  /** Detach listeners cleanly. */
  close(): void;
}

/**
 * Connect an `McpProtocolDispatcher` to newline-delimited JSON-RPC over stdio.
 * Strictly writes only JSON-RPC frames to `output` (never logs to stdout).
 */
export function attachStdioTransport(
  dispatcher: McpProtocolDispatcher,
  input: Readable,
  output: Writable,
  onError?: (error: Error) => void,
): StdioTransportHandle {
  let buffer = '';
  let closed = false;
  let queue: Promise<void> = Promise.resolve();

  let resolveClosed!: () => void;
  const closedPromise = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });

  const writeResponse = (response: JsonRpcResponse): void => {
    if (closed || output.destroyed || !output.writable) return;
    output.write(`${JSON.stringify(response)}\n`);
  };

  const processLine = (line: string): void => {
    const trimmed = line.trim();
    if (trimmed === '') return;

    queue = queue.then(async () => {
      if (closed) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        writeResponse({
          jsonrpc: '2.0',
          id: null,
          error: { code: JSON_RPC_ERRORS.PARSE_ERROR, message: 'Invalid JSON payload.' },
        });
        return;
      }

      try {
        const response = await dispatcher.handleMessage(parsed);
        if (response !== null) {
          writeResponse(response);
        }
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        onError?.(err);
      }
    });
  };

  const MAX_STDIO_BUFFER_CHARS = 16 * 1024 * 1024;

  const onData = (chunk: Buffer | string): void => {
    buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    if (buffer.length > MAX_STDIO_BUFFER_CHARS) {
      buffer = '';
      onError?.(new Error(`MCP stdio message exceeded maximum buffer size (${MAX_STDIO_BUFFER_CHARS} bytes).`));
      writeResponse({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32600,
          message: `Message exceeds maximum size (${MAX_STDIO_BUFFER_CHARS} bytes).`,
        },
      });
      return;
    }
    let newlineIndex = buffer.indexOf('\n');
    while (newlineIndex >= 0) {
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      processLine(line);
      newlineIndex = buffer.indexOf('\n');
    }
  };

  const finish = (): void => {
    if (buffer.trim().length > 0) {
      const remaining = buffer;
      buffer = '';
      processLine(remaining);
    }
    void queue.finally(() => {
      closed = true;
      resolveClosed();
    });
  };

  const onInputError = (error: Error): void => {
    onError?.(error);
    finish();
  };

  input.on('data', onData);
  input.on('end', finish);
  input.on('close', finish);
  input.on('error', onInputError);

  return {
    closed: closedPromise,
    close(): void {
      if (closed) return;
      closed = true;
      input.off('data', onData);
      input.off('end', finish);
      input.off('close', finish);
      input.off('error', onInputError);
      resolveClosed();
    },
  };
}
