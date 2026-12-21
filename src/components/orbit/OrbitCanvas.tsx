import { useEffect, useRef } from 'react';
import type { ThemeName } from '../../lib/prefs';
import { CORE_PALETTE, type OrbitKey } from './palette';
import { OrbitScene, type SceneDatum } from './orbitScene';

/**
 * The WebGL half of the Financial Orbit — the only module that imports
 * three.js, loaded lazily (its own chunk) and only on devices that get the
 * 3D version. The scene is rebuilt on a theme change (materials, blending
 * and lighting all differ per theme) and updated in place when data or the
 * highlighted orbit changes.
 */
export default function OrbitCanvas({
  data,
  theme,
  animate,
  active,
  onHover,
  onSelect,
  onFail,
}: {
  data: SceneDatum[];
  theme: ThemeName;
  animate: boolean;
  active: OrbitKey | null;
  onHover: (key: OrbitKey | null) => void;
  onSelect: (key: OrbitKey) => void;
  onFail: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<OrbitScene | null>(null);
  const handlers = useRef({ onHover, onSelect, onFail });
  handlers.current = { onHover, onSelect, onFail };
  const dataRef = useRef(data);
  dataRef.current = data;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let scene: OrbitScene;
    try {
      scene = new OrbitScene(
        host,
        dataRef.current,
        { dark: theme !== 'pearl', pearl: theme === 'pearl', core: CORE_PALETTE[theme] },
        {
          animate,
          onHover: (k) => handlers.current.onHover(k),
          onSelect: (k) => handlers.current.onSelect(k),
          onContextLost: () => handlers.current.onFail(),
        },
      );
    } catch {
      handlers.current.onFail();
      return;
    }
    sceneRef.current = scene;
    return () => {
      scene.dispose();
      sceneRef.current = null;
    };
    // `animate` is applied live below; only a theme change needs a rebuild.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  useEffect(() => {
    sceneRef.current?.setData(data);
  }, [data]);

  useEffect(() => {
    sceneRef.current?.setActive(active);
  }, [active]);

  useEffect(() => {
    sceneRef.current?.setAnimate(animate);
  }, [animate]);

  return <div ref={hostRef} className="absolute inset-0" />;
}
