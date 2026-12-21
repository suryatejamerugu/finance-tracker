import { getPrefs } from './prefs';
import { Spring, SPRING } from './spring';

/**
 * One delegated pointer listener drives every `.spatial` surface in the app:
 * the cursor spotlight and rim light (any spatial card) and the 3D tilt
 * (cards that opt in with `data-tilt`, optionally `data-tilt="6"` for a
 * custom max angle). It writes CSS variables straight onto the hovered
 * element inside one rAF per frame — nothing goes through React state, so
 * moving the mouse across the dashboard never re-renders a component.
 *
 * Mouse only: touch has no hover, and a card tilting under a finger fights
 * the scroll gesture. Tilt is skipped at minimal motion (and springs snap
 * there anyway); the spotlight stays, since it's a hover affordance, not
 * movement.
 */

interface TiltSprings {
  rx: Spring;
  ry: Spring;
}

const tilts = new WeakMap<HTMLElement, TiltSprings>();

function tiltFor(el: HTMLElement): TiltSprings {
  let t = tilts.get(el);
  if (!t) {
    t = {
      rx: new Spring(0, (v) => el.style.setProperty('--rx', `${v.toFixed(3)}deg`)),
      ry: new Spring(0, (v) => el.style.setProperty('--ry', `${v.toFixed(3)}deg`)),
    };
    tilts.set(el, t);
  }
  return t;
}

function release(el: HTMLElement) {
  el.style.setProperty('--spot', '0');
  const t = tilts.get(el);
  if (t) {
    t.rx.set(0, SPRING.tilt);
    t.ry.set(0, SPRING.tilt);
  }
}

export function attachSpatialSurfaces(): () => void {
  let current: HTMLElement | null = null;
  let pending: PointerEvent | null = null;
  let frame = 0;

  function process() {
    frame = 0;
    const e = pending;
    pending = null;
    if (!e) return;

    const target = e.target instanceof Element ? e.target.closest<HTMLElement>('.spatial, [data-tilt]') : null;
    if (target !== current) {
      if (current) release(current);
      current = target;
    }
    if (!target) return;

    const rect = target.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    target.style.setProperty('--mx', `${x}px`);
    target.style.setProperty('--my', `${y}px`);
    target.style.setProperty('--spot', '1');

    const tiltAttr = target.getAttribute('data-tilt');
    if (tiltAttr !== null && getPrefs().effectiveMotion !== 'minimal') {
      const max = Number(tiltAttr) || 4;
      const nx = x / rect.width - 0.5;
      const ny = y / rect.height - 0.5;
      const t = tiltFor(target);
      t.ry.set(nx * max * 2, SPRING.tilt);
      t.rx.set(-ny * max * 2, SPRING.tilt);
    }
  }

  function onMove(e: PointerEvent) {
    if (e.pointerType !== 'mouse') return;
    pending = e;
    if (!frame) frame = requestAnimationFrame(process);
  }

  function onLeaveWindow() {
    if (current) release(current);
    current = null;
  }

  document.addEventListener('pointermove', onMove, { passive: true });
  document.documentElement.addEventListener('pointerleave', onLeaveWindow);
  window.addEventListener('blur', onLeaveWindow);

  return () => {
    document.removeEventListener('pointermove', onMove);
    document.documentElement.removeEventListener('pointerleave', onLeaveWindow);
    window.removeEventListener('blur', onLeaveWindow);
    if (frame) cancelAnimationFrame(frame);
  };
}
