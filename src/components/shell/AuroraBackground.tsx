/**
 * The atmospheric layer behind everything: drifting aurora light (pure
 * radial gradients moved with transforms — no CSS blur filter, which would
 * cost a full-screen blur pass every frame), a faint dot grid fading out
 * from the top, fine grain, and a vignette. Fixed and non-interactive.
 *
 * Motion is CSS-only and keyed off <html data-ambient>: paused at Balanced
 * and Minimal motion or when the user pauses ambient animation, and
 * throttled by the browser automatically in background tabs.
 */
export function AuroraBackground() {
  return (
    <div className="aurora" aria-hidden="true">
      <div className="aurora-blob b1" />
      <div className="aurora-blob b2" />
      <div className="aurora-blob b3" />
      <div className="aurora-blob b4" />
      <div className="aurora-grid" />
      <div className="aurora-horizon" />
      <div className="aurora-grain" />
      <div className="aurora-vignette" />
    </div>
  );
}
