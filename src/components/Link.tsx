import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { navigate, preloadRoute } from '../lib/router';

/**
 * An in-app link: a real <a href> (so middle-click, copy link and no-JS all
 * still work) that navigates client-side on a plain left click, and starts
 * fetching the target page's code as soon as it's hovered or focused.
 */
export function Link({ href, onClick, onMouseEnter, onFocus, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  function handleClick(e: MouseEvent<HTMLAnchorElement>) {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void navigate(href);
  }
  return (
    <a
      {...rest}
      href={href}
      onClick={handleClick}
      onMouseEnter={(e) => {
        preloadRoute(href);
        onMouseEnter?.(e);
      }}
      onFocus={(e) => {
        preloadRoute(href);
        onFocus?.(e);
      }}
    />
  );
}
