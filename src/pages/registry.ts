import type { ComponentType } from 'react';
import type { Route } from '../lib/router';

export interface PageProps {
  onChanged: () => void;
  userLabel: string | null;
  hideBalances: boolean;
}

/**
 * Each page is its own chunk, fetched the first time it's needed — or
 * earlier, when its dock item or link is hovered. Loaded components are kept
 * here so a navigation renders synchronously inside its view transition
 * (React.lazy would always suspend once, and the transition would capture
 * the loading fallback instead of the page).
 */
const loaders: Record<Route, () => Promise<ComponentType<PageProps>>> = {
  '/': () => import('./Dashboard').then((m) => m.Dashboard),
  '/reports': () => import('./Reports').then((m) => m.Reports),
  '/review': () => import('./Review').then((m) => m.Review),
  '/about': () => import('./About').then((m) => m.About),
};

const loaded = new Map<Route, ComponentType<PageProps>>();
const inflight = new Map<Route, Promise<ComponentType<PageProps>>>();

export function loadPage(route: Route): Promise<ComponentType<PageProps>> {
  const ready = loaded.get(route);
  if (ready) return Promise.resolve(ready);
  let p = inflight.get(route);
  if (!p) {
    p = loaders[route]().then((c) => {
      loaded.set(route, c);
      return c;
    });
    inflight.set(route, p);
  }
  return p;
}

export function getLoadedPage(route: Route): ComponentType<PageProps> | undefined {
  return loaded.get(route);
}
