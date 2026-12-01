import type { SlashCommandItem } from './slashCommands.js';
import { cn } from '@/lib/utils';

interface SlashCommandMenuProps {
  items: readonly SlashCommandItem[];
  activeIndex: number;
  position: { top: number; left: number };
  onSelect: (item: SlashCommandItem) => void;
  onHighlight: (index: number) => void;
}

/** Floating slash-command palette anchored near the CodeMirror caret. */
export function SlashCommandMenu({
  items,
  activeIndex,
  position,
  onSelect,
  onHighlight,
}: SlashCommandMenuProps) {
  return (
    <div
      role="listbox"
      aria-label="Slash commands"
      className="fixed z-50 max-h-72 w-72 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      style={{ top: position.top, left: position.left }}
      onMouseDown={(event) => {
        // Keep CodeMirror focus so inserting the snippet applies directly at the caret.
        event.preventDefault();
      }}
    >
      {items.length === 0 ? (
        <p className="px-2.5 py-2 text-xs text-muted-foreground">No matching blocks.</p>
      ) : (
        items.map((item, index) => {
          const selected = index === activeIndex;
          return (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={selected}
              className={cn(
                'flex w-full flex-col items-start rounded-sm px-2.5 py-1.5 text-left text-xs transition-colors',
                selected ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
              )}
              onMouseEnter={() => onHighlight(index)}
              onClick={() => onSelect(item)}
            >
              <span className="font-medium">{item.label}</span>
              <span className="text-[11px] text-muted-foreground">{item.description}</span>
            </button>
          );
        })
      )}
    </div>
  );
}
