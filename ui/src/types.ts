export type View = 'today' | 'journal' | 'qa' | 'projects' | 'notes' | 'tasks' | 'databases' | 'templates' | 'discovery' | 'graph' | 'insights' | 'organization' | 'settings';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export interface WorkspaceDocument {
  id?: string;
  path: string;
  name: string;
  kind?: 'attachment' | 'html';
}
