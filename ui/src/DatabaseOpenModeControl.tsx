import { AppWindow, Maximize2, PanelRight } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DATABASE_OPEN_MODE_OPTIONS,
  type DatabaseOpenMode,
} from './databaseOpenMode';

function ModeIcon({ mode }: { mode: DatabaseOpenMode }) {
  if (mode === 'dialog') return <AppWindow className="size-3.5 text-muted-foreground" aria-hidden="true" />;
  if (mode === 'full') return <Maximize2 className="size-3.5 text-muted-foreground" aria-hidden="true" />;
  return <PanelRight className="size-3.5 text-muted-foreground" aria-hidden="true" />;
}

/**
 * Compact Notion-style row-open selector (`Sheet`, `Dialog`, or `Full screen`).
 */
export function DatabaseOpenModeControl({
  value,
  onChange,
  compact = false,
  ariaLabel = 'Open database rows in',
}: {
  value: DatabaseOpenMode;
  onChange: (mode: DatabaseOpenMode) => void;
  compact?: boolean;
  ariaLabel?: string;
}) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as DatabaseOpenMode)}>
      <SelectTrigger
        className={compact ? 'h-7 w-auto shrink-0 gap-1.5 px-2 text-[11px]' : 'h-8 w-auto shrink-0 gap-1.5 text-xs'}
        aria-label={ariaLabel}
        title="Choose how clicking a database row opens the record"
      >
        <ModeIcon mode={value} />
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {DATABASE_OPEN_MODE_OPTIONS.map((option) => (
          <SelectItem key={option.id} value={option.id}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
