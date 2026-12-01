export interface ParsedCliOptions {
  help: boolean;
  version: boolean;
  targetFolder: string;
  create: boolean;
  openBrowser: boolean;
  autoSeed: boolean;
  devMode: boolean;
  host: string;
  port: number;
}

export function parseCliArgs(
  argv: readonly string[],
  cwd?: string,
): ParsedCliOptions;

export function formatCliHelp(): string;
