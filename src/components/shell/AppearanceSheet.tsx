import { Check } from 'lucide-react';
import { usePrefs } from '../../hooks/usePrefs';
import { MOTION_LEVELS, setAmbientPaused, setMotionPref, switchThemeAnimated, THEMES } from '../../lib/prefs';
import { Sheet } from '../Sheet';

/**
 * Theme and motion settings. Picking a theme plays a circular reveal from
 * the card you clicked (View Transitions, when available and motion allows).
 * Motion has three levels, plus a separate "pause ambient animation" switch
 * for someone who likes interactive feedback but not drifting light.
 */
export function AppearanceSheet({ onClose }: { onClose: () => void }) {
  const prefs = usePrefs();

  return (
    <Sheet ariaLabel="Appearance" onClose={onClose} surfaceClassName="max-h-[90dvh] w-full max-w-lg overflow-y-auto p-6">
      {(requestClose) => (
        <>
          <div className="mb-5 flex items-start justify-between gap-3">
            <div>
              <div className="eyebrow mb-1">Personalize</div>
              <h2 className="text-[20px] font-semibold">Appearance</h2>
            </div>
            <button type="button" onClick={requestClose} aria-label="Close" className="btn-glass flex h-9 w-9 items-center justify-center rounded-full text-[15px]">
              ✕
            </button>
          </div>

          <fieldset>
            <legend className="eyebrow mb-2.5">Theme</legend>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {THEMES.map((t) => {
                const active = prefs.theme === t.value;
                return (
                  <button
                    key={t.value}
                    type="button"
                    aria-pressed={active}
                    onClick={(e) => switchThemeAnimated(t.value, { x: e.clientX, y: e.clientY })}
                    className={`group relative overflow-hidden rounded-2xl border p-2.5 text-left transition-[border-color,box-shadow] duration-300 ${
                      active
                        ? 'border-brand shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_25%,transparent)]'
                        : 'border-rule hover:border-rule-strong'
                    }`}
                  >
                    {/* A miniature of the theme: its background, a glass card, and its two accents as light. */}
                    <span
                      aria-hidden="true"
                      className="relative block h-[72px] overflow-hidden rounded-xl"
                      style={{ background: t.swatch[0] }}
                    >
                      <span className="absolute -left-4 -top-6 h-20 w-20 rounded-full opacity-70 blur-xl" style={{ background: t.swatch[1] }} />
                      <span className="absolute -right-3 top-2 h-14 w-14 rounded-full opacity-60 blur-xl" style={{ background: t.swatch[2] }} />
                      <span
                        className="absolute bottom-2 left-2 right-2 h-7 rounded-lg border"
                        style={{
                          background: t.value === 'pearl' ? 'rgb(255 255 255 / 0.7)' : 'rgb(255 255 255 / 0.06)',
                          borderColor: t.value === 'pearl' ? 'rgb(255 255 255 / 0.9)' : 'rgb(255 255 255 / 0.1)',
                        }}
                      >
                        <span className="absolute left-2 top-1/2 h-1.5 w-8 -translate-y-1/2 rounded-full" style={{ background: t.swatch[1] }} />
                        <span className="absolute right-2 top-1/2 h-1.5 w-4 -translate-y-1/2 rounded-full" style={{ background: t.swatch[2] }} />
                      </span>
                    </span>
                    <span className="mt-2 flex items-center justify-between gap-2 px-0.5">
                      <span className="text-[13px] font-medium text-ink">{t.label}</span>
                      {active && (
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-paper">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block px-0.5 text-[11.5px] leading-snug text-faint">{t.description}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="mt-6">
            <legend className="eyebrow mb-2.5">Motion</legend>
            <div className="grid gap-2" role="radiogroup" aria-label="Motion level">
              {MOTION_LEVELS.map((m) => {
                const active = prefs.motion === m.value;
                return (
                  <button
                    key={m.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setMotionPref(m.value)}
                    className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors duration-200 ${
                      active ? 'border-brand bg-brand-soft' : 'border-rule hover:border-rule-strong'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${active ? 'border-brand' : 'border-rule-strong'}`}
                    >
                      {active && <span className="h-2 w-2 rounded-full bg-brand" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[13.5px] font-medium text-ink">{m.label}</span>
                      <span className="block text-[12px] text-faint">{m.description}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {prefs.systemReducedMotion && (
              <p className="mt-2.5 rounded-lg border border-rule bg-amber-soft px-3 py-2 text-[12px] text-amber">
                Your device asks apps to reduce motion, so Minimal is applied regardless of the choice above.
              </p>
            )}
          </fieldset>

          <div className="mt-6 flex items-center justify-between gap-4 rounded-xl border border-rule px-3.5 py-3">
            <span>
              <span className="block text-[13.5px] font-medium text-ink" id="ambient-label">
                Pause ambient animation
              </span>
              <span className="block text-[12px] text-faint">Freeze the drifting background light and glowing edges.</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.ambientPaused}
              aria-labelledby="ambient-label"
              onClick={() => setAmbientPaused(!prefs.ambientPaused)}
              className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors duration-300 ${
                prefs.ambientPaused ? 'border-brand bg-brand/60' : 'border-rule-strong bg-raised/60'
              }`}
            >
              <span
                aria-hidden="true"
                className="absolute top-[3px] h-5 w-5 rounded-full bg-ink shadow-md transition-[left] duration-300 ease-[var(--ease-out-expo)]"
                style={{ left: prefs.ambientPaused ? 'calc(100% - 23px)' : '3px' }}
              />
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
