import { useEffect, useReducer, useRef } from 'react';

export interface PresenceItem<T> {
  item: T;
  key: string;
  /** 'enter' for an item that arrived after the list first mounted, 'exit' while a removed item plays its exit animation. */
  state: 'initial' | 'enter' | 'stable' | 'exit';
  /** Position in the first render, for staggered entry. */
  index: number;
}

/**
 * Keeps a removed item rendered (flagged 'exit') for `exitMs` so it can
 * animate out instead of vanishing, and flags items that arrive later as
 * 'enter'. `resetKey` (e.g. a filter tab) means "this is a different list
 * now": everything restarts as a fresh staggered entry, with no exits
 * played for what the filter hid.
 */
export function usePresence<T>(items: T[], keyOf: (item: T) => string, resetKey = '', exitMs = 260): PresenceItem<T>[] {
  const [, force] = useReducer((x: number) => x + 1, 0);
  const prev = useRef<Array<{ key: string; item: T }>>([]);
  const exiting = useRef(new Map<string, { item: T; index: number }>());
  const known = useRef(new Set<string>());
  const lastReset = useRef(resetKey);
  const mounted = useRef(false);
  const fresh = lastReset.current !== resetKey || !mounted.current;

  const keys = new Set(items.map(keyOf));
  if (fresh) {
    exiting.current.clear();
  } else {
    prev.current.forEach((p, i) => {
      if (!keys.has(p.key) && !exiting.current.has(p.key)) exiting.current.set(p.key, { item: p.item, index: i });
    });
  }
  for (const k of keys) exiting.current.delete(k);

  const out: PresenceItem<T>[] = items.map((item, index) => {
    const key = keyOf(item);
    const state = fresh ? 'initial' : known.current.has(key) ? 'stable' : 'enter';
    return { item, key, state, index };
  });
  [...exiting.current.entries()]
    .sort((a, b) => a[1].index - b[1].index)
    .forEach(([key, v]) => out.splice(Math.min(v.index, out.length), 0, { item: v.item, key, state: 'exit', index: v.index }));

  useEffect(() => {
    prev.current = items.map((item) => ({ key: keyOf(item), item }));
    if (lastReset.current !== resetKey) known.current = new Set();
    items.forEach((item) => known.current.add(keyOf(item)));
    lastReset.current = resetKey;
    mounted.current = true;
    if (exiting.current.size === 0) return;
    const t = window.setTimeout(() => {
      exiting.current.clear();
      force();
    }, exitMs);
    return () => window.clearTimeout(t);
  });

  return out;
}

/** The class for each presence state — staggered rise for first paint, a single rise for a new arrival, slide-out for removal. */
export function presenceClass(state: PresenceItem<unknown>['state']): string {
  return state === 'exit' ? 'row-exit' : state === 'stable' ? '' : 'stagger-in';
}
