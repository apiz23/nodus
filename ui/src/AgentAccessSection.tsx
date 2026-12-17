import { useState } from 'react';
import { Bot, Check, Copy, Terminal } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

function copyText(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText !== undefined) {
    return navigator.clipboard.writeText(text);
  }
  return Promise.reject(new Error('Clipboard is unavailable. Select and copy the text manually.'));
}

export function buildAgentConfig(vaultPath: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        nodus: {
          command: 'npx',
          args: ['@apiz23/nodus', 'mcp', '--vault', vaultPath],
        },
      },
    },
    null,
    2,
  );
}

export function buildAgentCommand(vaultPath: string): string {
  return `npx @apiz23/nodus mcp --vault "${vaultPath}"`;
}

export function AgentAccessSection({ vaultPath }: { vaultPath: string | null | undefined }) {
  const path = vaultPath && vaultPath.trim() !== '' ? vaultPath : '/path/to/your/vault';
  const config = buildAgentConfig(path);
  const command = buildAgentCommand(path);
  const [copied, setCopied] = useState<'config' | 'command' | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  async function copy(kind: 'config' | 'command', value: string): Promise<void> {
    setCopyError(null);
    try {
      await copyText(value);
      setCopied(kind);
      window.setTimeout(() => setCopied((current) => (current === kind ? null : current)), 1800);
    } catch (error) {
      setCopyError(error instanceof Error ? error.message : 'Could not copy. Select and copy the text manually.');
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2.5 rounded-md border bg-muted/30 px-3 py-2.5">
        <Bot className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold">Local MCP server included</span>
            <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">Local only</Badge>
          </div>
          <p className="mt-1 max-w-[68ch] text-[11px] leading-relaxed text-muted-foreground">
            AI coding and personal agents can connect to this vault through the local MCP server. They can read and search
            notes, create and update notes, append to today&apos;s daily log, query and update database rows, and work with
            tasks. Nothing is sent to a cloud. Agents use files and MCP tools — not the visual knowledge graph.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5" aria-label="What agents can access">
        <Badge variant="outline" className="font-normal text-[10px]">Notes</Badge>
        <Badge variant="outline" className="font-normal text-[10px]">Search</Badge>
        <Badge variant="outline" className="font-normal text-[10px]">Daily log</Badge>
        <Badge variant="outline" className="font-normal text-[10px]">Databases</Badge>
        <Badge variant="outline" className="font-normal text-[10px]">Tasks</Badge>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-muted-foreground">Terminal command</span>
          <Button type="button" variant="outline" size="xs" onClick={() => void copy('command', command)}>
            {copied === 'command' ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
            {copied === 'command' ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <div className="flex items-start gap-2 rounded-md border bg-muted/20 px-2.5 py-2">
          <Terminal className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <code className="min-w-0 flex-1 break-all font-mono text-[10.5px] leading-relaxed">{command}</code>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-muted-foreground">MCP client config (Claude Code, Cursor, Codex, Antigravity)</span>
          <Button type="button" variant="outline" size="xs" onClick={() => void copy('config', config)}>
            {copied === 'config' ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
            {copied === 'config' ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <pre className="overflow-x-auto rounded-md border bg-muted/20 px-2.5 py-2 font-mono text-[10.5px] leading-relaxed">{config}</pre>
      </div>

      {copyError !== null ? <p role="alert" className="text-[11px] text-destructive">{copyError}</p> : null}

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Try asking your agent: “Summarize today&apos;s daily log” or “Create a test case for login validation”. Add{' '}
        <code className="font-mono">--read-only</code> to the args to let the agent only read and search your vault.
      </p>
    </div>
  );
}
