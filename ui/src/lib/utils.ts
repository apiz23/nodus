export type ClassValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | ClassValue[]
  | { [className: string]: boolean | null | undefined };

function collectClasses(input: ClassValue, out: string[]): void {
  if (!input || input === true) return;
  if (typeof input === 'string' || typeof input === 'number') {
    for (const token of String(input).trim().split(/\s+/)) {
      if (token.length > 0) out.push(token);
    }
    return;
  }
  if (Array.isArray(input)) {
    for (const item of input) collectClasses(item, out);
    return;
  }
  for (const [key, enabled] of Object.entries(input)) {
    if (enabled) collectClasses(key, out);
  }
}

interface ConflictSpec {
  group: string;
  clears?: string[];
}

const SINGLETON_PREFIXES = [
  'bg-', 'font-', 'leading-', 'tracking-', 'shadow-', 'z-', 'opacity-',
  'justify-', 'items-', 'content-', 'self-', 'cursor-', 'pointer-events-', 'select-',
  'min-w-', 'max-w-', 'min-h-', 'max-h-', 'top-', 'right-', 'bottom-', 'left-',
  'pt-', 'pr-', 'pb-', 'pl-', 'mt-', 'mr-', 'mb-', 'ml-',
  'gap-x-', 'gap-y-', 'overflow-x-', 'overflow-y-', 'rounded-',
];

const DISPLAY_TOKENS = new Set([
  'block', 'inline-block', 'inline', 'flex', 'inline-flex',
  'grid', 'inline-grid', 'table', 'inline-table', 'contents', 'hidden',
]);
const POSITION_TOKENS = new Set(['static', 'fixed', 'absolute', 'relative', 'sticky']);
const FLEX_DIR_TOKENS = new Set(['flex-row', 'flex-row-reverse', 'flex-col', 'flex-col-reverse']);
const FLEX_WRAP_TOKENS = new Set(['flex-wrap', 'flex-wrap-reverse', 'flex-nowrap']);
const FLEX_SIZE_TOKENS = new Set(['flex-1', 'flex-auto', 'flex-initial', 'flex-none']);
const WHITESPACE_TOKENS = new Set([
  'whitespace-normal', 'whitespace-nowrap', 'whitespace-pre',
  'whitespace-pre-line', 'whitespace-pre-wrap', 'whitespace-break-spaces',
]);
const ALIGN_TOKENS = new Set([
  'align-baseline', 'align-top', 'align-middle', 'align-bottom',
  'align-text-top', 'align-text-bottom', 'align-sub', 'align-super',
]);
const TEXT_SIZE_TOKENS = new Set([
  'text-xs', 'text-sm', 'text-base', 'text-lg', 'text-xl', 'text-2xl', 'text-3xl', 'text-4xl',
]);
const TEXT_ALIGN_TOKENS = new Set(['text-left', 'text-center', 'text-right', 'text-justify', 'text-start', 'text-end']);
const BORDER_STYLE_TOKENS = new Set([
  'border-solid', 'border-dashed', 'border-dotted', 'border-double', 'border-hidden', 'border-none',
]);
const SR_TOKENS = new Set(['sr-only', 'not-sr-only']);

function conflictSpec(token: string): ConflictSpec | null {
  const colon = token.lastIndexOf(':');
  const variant = colon === -1 ? '' : token.slice(0, colon + 1);
  const base = colon === -1 ? token : token.slice(colon + 1);
  const v = (group: string, clears?: string[]): ConflictSpec => ({
    group: `${variant}${group}`,
    clears: clears?.map((item) => `${variant}${item}`),
  });

  if (DISPLAY_TOKENS.has(base)) return v('display');
  if (POSITION_TOKENS.has(base)) return v('position');
  if (FLEX_DIR_TOKENS.has(base)) return v('flex-dir');
  if (FLEX_WRAP_TOKENS.has(base)) return v('flex-wrap');
  if (FLEX_SIZE_TOKENS.has(base)) return v('flex-size');
  if (WHITESPACE_TOKENS.has(base)) return v('whitespace');
  if (ALIGN_TOKENS.has(base)) return v('align');
  if (SR_TOKENS.has(base)) return v('sr');
  if (BORDER_STYLE_TOKENS.has(base)) return v('border-style');

  if (base === 'truncate' || base === 'text-ellipsis' || base === 'text-clip') return v('text-overflow');

  if (base.startsWith('p-')) return v('p-', ['px-', 'py-', 'pt-', 'pr-', 'pb-', 'pl-']);
  if (base.startsWith('px-')) return v('px-', ['pl-', 'pr-']);
  if (base.startsWith('py-')) return v('py-', ['pt-', 'pb-']);

  if (base.startsWith('m-')) return v('m-', ['mx-', 'my-', 'mt-', 'mr-', 'mb-', 'ml-']);
  if (base.startsWith('mx-')) return v('mx-', ['ml-', 'mr-']);
  if (base.startsWith('my-')) return v('my-', ['mt-', 'mb-']);

  if (base.startsWith('inset-x-')) return v('inset-x-', ['left-', 'right-']);
  if (base.startsWith('inset-y-')) return v('inset-y-', ['top-', 'bottom-']);
  if (base.startsWith('inset-')) return v('inset-', ['inset-x-', 'inset-y-', 'top-', 'right-', 'bottom-', 'left-']);

  if (base.startsWith('gap-x-')) return v('gap-x-');
  if (base.startsWith('gap-y-')) return v('gap-y-');
  if (base.startsWith('gap-')) return v('gap-', ['gap-x-', 'gap-y-']);

  if (base.startsWith('overflow-x-')) return v('overflow-x-');
  if (base.startsWith('overflow-y-')) return v('overflow-y-');
  if (base.startsWith('overflow-')) return v('overflow-', ['overflow-x-', 'overflow-y-']);

  if (base.startsWith('size-')) return v('size-', ['w-', 'h-']);
  if (base.startsWith('w-')) return v('w-');
  if (base.startsWith('h-')) return v('h-');

  if (base === 'shadow' || base.startsWith('shadow-')) return v('shadow-');
  if (base === 'rounded' || base === 'rounded-none' || base === 'rounded-full') {
    return v('rounded-');
  }

  if (TEXT_SIZE_TOKENS.has(base) || /^text-\[\d/.test(base)) return v('text-size');
  if (TEXT_ALIGN_TOKENS.has(base)) return v('text-align');
  if (base === 'text-foreground' || base.startsWith('text-')) return v('text-color');

  if (base === 'border' || /^border-\d/.test(base) || /^border-\[\d/.test(base)) {
    return v('border-w', ['border-w-x', 'border-w-y', 'border-w-t', 'border-w-r', 'border-w-b', 'border-w-l']);
  }
  if (/^border-x($|-\d|-\[)/.test(base)) return v('border-w-x', ['border-w-l', 'border-w-r']);
  if (/^border-y($|-\d|-\[)/.test(base)) return v('border-w-y', ['border-w-t', 'border-w-b']);
  if (/^border-t($|-\d|-\[)/.test(base)) return v('border-w-t');
  if (/^border-r($|-\d|-\[)/.test(base)) return v('border-w-r');
  if (/^border-b($|-\d|-\[)/.test(base)) return v('border-w-b');
  if (/^border-l($|-\d|-\[)/.test(base)) return v('border-w-l');
  if (base.startsWith('border-')) return v('border-color');

  for (const prefix of SINGLETON_PREFIXES) {
    if (base.startsWith(prefix)) return v(prefix);
  }
  return null;
}

/** Merge conditional class values while letting later Tailwind utility tokens override conflicting earlier ones. */
export function cn(...inputs: ClassValue[]): string {
  const raw: string[] = [];
  for (const input of inputs) collectClasses(input, raw);
  const result: string[] = [];
  const groupIndex = new Map<string, number>();
  for (const token of raw) {
    const spec = conflictSpec(token);
    if (spec === null) {
      if (!result.includes(token)) result.push(token);
      continue;
    }
    const previous = groupIndex.get(spec.group);
    if (previous !== undefined) result[previous] = '';
    if (spec.clears) {
      for (const cleared of spec.clears) {
        const idx = groupIndex.get(cleared);
        if (idx !== undefined) {
          result[idx] = '';
          groupIndex.delete(cleared);
        }
      }
    }
    groupIndex.set(spec.group, result.length);
    result.push(token);
  }
  return result.filter(Boolean).join(' ');
}
