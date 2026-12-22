import { flushSync } from 'react-dom';
import { isMinimalMotion } from './prefs';

/**
 * A few pages, picked by pathname — still not worth a router dependency, but
 * navigation is now client-side instead of a full reload: the dock and
 * aurora stay put, and the page swap runs through the View Transitions API
 * (a short rise/fade; see index.css) where the browser supports it.
 *
 * Each page's chunk is awaited BEFORE the transition starts, so the
 * transition captures the real new page rather than a loading fallback.
 * Unknown paths fall back to the dashboard, as before; netlify.toml's SPA
 * redirect keeps deep links and reloads working.
 */
export type Route = '/' | '/reports' | '/review' | '/about';

const ROUTES: readonly Route[] = ['/', '/reports', '/review', '/about'];

export function normalizeRoute(pathname: string): Route {
  const p = pathname.replace(/\/+$/, '') || '/';
  return (ROUTES as readonly string[]).includes(p) ? (p as Route) : '/';
}

let current: Route = normalizeRoute(window.location.pathname);
const listeners = new Set<() => void>();
let loader: ((route: Route) => Promise<unknown>) | null = null;

function emit() {
  listeners.forEach((l) => l());
}

export function getRoute(): Route {
  return current;
}

export function subscribeRoute(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** App registers how to fetch a page's code, so the router can preload it on hover and await it before navigating. */
export function setPageLoader(fn: (route: Route) => Promise<unknown>) {
  loader = fn;
}

export function preloadRoute(href: string) {
  void loader?.(normalizeRoute(new URL(href, window.location.href).pathname));
}

type ViewTransitionDoc = Document & { startViewTransition?: (cb: () => void) => unknown };

export async function navigate(href: string) {
  const url = new URL(href, window.location.href);
  if (url.origin !== window.location.origin) {
    window.location.href = href;
    return;
  }
  const route = normalizeRoute(url.pathname);
  if (route === current) {
    if (url.hash) {
      history.replaceState(null, '', url.pathname + url.hash);
      emit();
    } else {
      window.scrollTo({ top: 0, behavior: isMinimalMotion() ? 'auto' : 'smooth' });
    }
    return;
  }

  await loader?.(route);

  const commit = () => {
    history.pushState(null, '', url.pathname + url.search + url.hash);
    current = route;
    emit();
    if (!url.hash) window.scrollTo(0, 0);
  };

  const doc = document as ViewTransitionDoc;
  if (doc.startViewTransition && !isMinimalMotion()) {
    doc.startViewTransition(() => flushSync(commit));
  } else {
    commit();
  }
}

window.addEventListener('popstate', () => {
  const route = normalizeRoute(window.location.pathname);
  void (loader?.(route) ?? Promise.resolve()).then(() => {
    current = route;
    emit();
  });
});
