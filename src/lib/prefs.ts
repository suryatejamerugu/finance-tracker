/**
 * Appearance and motion preferences — theme, motion level, and whether
 * decorative ambient animation is paused. One small external store (read
 * through usePrefs) so the DOM attributes CSS keys off of, the spring
 * engine, the 3D orbit and the React tree all agree on the same values.
 *
 * Every write mirrors to <html> data attributes; index.html's boot script
 * applies the same attributes before first paint so a reload never flashes
 * the wrong theme or plays motion a user turned off.
 */
export type ThemeName = 'midnight' | 'pearl' | 'emerald';
export type MotionLevel = 'immersive' | 'balanced' | 'minimal';

export const THEMES: Array<{ value: ThemeName; label: string; description: string; swatch: [string, string, string] }> = [
  { value: 'midnight', label: 'Midnight Aurora', description: 'Violet and cyan light over deep midnight', swatch: ['#070910', '#8B5CF6', '#22D3EE'] },
  { value: 'pearl', label: 'Pearl Glass', description: 'Bright, clean glass with soft lavender', swatch: ['#F1F5F9', '#6366F1', '#14B8A6'] },
  { value: 'emerald', label: 'Emerald Luxe', description: 'Private-banking emerald with champagne gold', swatch: ['#071510', '#10B981', '#D5BD7A'] },
];

export const MOTION_LEVELS: Array<{ value: MotionLevel; label: string; description: string }> = [
  { value: 'immersive', label: 'Immersive', description: 'Cinematic entrance, interactive 3D and ambient light' },
  { value: 'balanced', label: 'Balanced', description: 'Still background, full interactive feedback' },
  { value: 'minimal', label: 'Minimal', description: 'Quick, lightweight transitions only' },
];

const THEME_KEY = 'ft.visualTheme';
/** The pre-redesign light/dark key. Read once as a fallback and kept in sync so an older build still opens in a matching mode. */
const LEGACY_THEME_KEY = 'ft.theme';
const MOTION_KEY = 'ft.motion';
const AMBIENT_KEY = 'ft.ambientPaused';

const THEME_COLOR: Record<ThemeName, string> = { midnight: '#070910', pearl: '#F1F5F9', emerald: '#071510' };

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode or a full quota: the choice still applies for this visit.
  }
}

function isTheme(v: string | null): v is ThemeName {
  return v === 'midnight' || v === 'pearl' || v === 'emerald';
}

function isMotion(v: string | null): v is MotionLevel {
  return v === 'immersive' || v === 'balanced' || v === 'minimal';
}

function initialTheme(): ThemeName {
  const stored = read(THEME_KEY);
  if (isTheme(stored)) return stored;
  const legacy = read(LEGACY_THEME_KEY);
  if (legacy === 'light') return 'pearl';
  if (legacy === 'dark') return 'midnight';
  return 'midnight';
}

const reducedMotionQuery = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

export interface Prefs {
  theme: ThemeName;
  /** What the user picked. */
  motion: MotionLevel;
  /** What actually applies — the OS's reduced-motion request always wins and clamps this to minimal. */
  effectiveMotion: MotionLevel;
  systemReducedMotion: boolean;
  ambientPaused: boolean;
}

function compute(theme: ThemeName, motion: MotionLevel, ambientPaused: boolean): Prefs {
  const systemReducedMotion = Boolean(reducedMotionQuery?.matches);
  return {
    theme,
    motion,
    effectiveMotion: systemReducedMotion ? 'minimal' : motion,
    systemReducedMotion,
    ambientPaused,
  };
}

let state: Prefs = compute(
  initialTheme(),
  ((m) => (isMotion(m) ? m : 'immersive'))(read(MOTION_KEY)),
  read(AMBIENT_KEY) === '1',
);

const listeners = new Set<() => void>();

function apply() {
  const root = document.documentElement;
  root.setAttribute('data-theme', state.theme);
  root.setAttribute('data-motion', state.effectiveMotion);
  root.setAttribute('data-ambient', state.ambientPaused || state.effectiveMotion !== 'immersive' ? 'off' : 'on');
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', THEME_COLOR[state.theme]));
}

function set(next: Prefs) {
  state = next;
  apply();
  listeners.forEach((l) => l());
}

reducedMotionQuery?.addEventListener('change', () => set(compute(state.theme, state.motion, state.ambientPaused)));

export function getPrefs(): Prefs {
  return state;
}

export function subscribePrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setThemePref(theme: ThemeName) {
  write(THEME_KEY, theme);
  write(LEGACY_THEME_KEY, theme === 'pearl' ? 'light' : 'dark');
  set(compute(theme, state.motion, state.ambientPaused));
}

export function setMotionPref(motion: MotionLevel) {
  write(MOTION_KEY, motion);
  set(compute(state.theme, motion, state.ambientPaused));
}

export function setAmbientPaused(paused: boolean) {
  write(AMBIENT_KEY, paused ? '1' : '0');
  set(compute(state.theme, state.motion, paused));
}

/** True when motion is minimal (by choice or OS request) — the one check every animation path makes before doing anything decorative. */
export function isMinimalMotion(): boolean {
  return state.effectiveMotion === 'minimal';
}

/**
 * Switches theme with a circular reveal from wherever the click happened,
 * using the View Transitions API when it's available and motion allows —
 * otherwise an instant swap, with CSS color transitions smoothing it.
 */
export function switchThemeAnimated(theme: ThemeName, origin?: { x: number; y: number }) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
  if (!doc.startViewTransition || isMinimalMotion() || theme === state.theme) {
    setThemePref(theme);
    return;
  }
  const root = document.documentElement;
  root.style.setProperty('--vt-x', `${origin?.x ?? window.innerWidth / 2}px`);
  root.style.setProperty('--vt-y', `${origin?.y ?? 0}px`);
  root.classList.add('vt-theme');
  const t = doc.startViewTransition(() => setThemePref(theme));
  void t.finished.finally(() => root.classList.remove('vt-theme'));
}
