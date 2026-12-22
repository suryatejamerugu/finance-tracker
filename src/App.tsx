import { lazy, Suspense, useEffect, useState } from 'react'
import { seedIfEmpty } from './lib/seed'
import { attachPressSpring } from './lib/pressSpring'
import { attachSpatialSurfaces } from './lib/spatial'
import { setPageLoader } from './lib/router'
import { useRoute } from './hooks/useRoute'
import { useSync } from './hooks/useSync'
import { useHideBalances } from './hooks/useHideBalances'
import { getLoadedPage, loadPage } from './pages/registry'
import { AuroraBackground } from './components/shell/AuroraBackground'
import { TopBar } from './components/shell/TopBar'
import { FloatingDock } from './components/shell/FloatingDock'
import { AppearanceSheet } from './components/shell/AppearanceSheet'
import { DataMenuModal } from './components/DataMenuModal'
import { UndoToast } from './components/UndoToast'
import { Footer } from './components/Footer'
import { DemoModeBar } from './components/DemoModeBar'
import { IS_DEMO } from './lib/mode'

setPageLoader(loadPage)

const CommandPalette = lazy(() => import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette })))

/**
 * The app shell: aurora light behind everything, a quiet top bar, the page,
 * and the floating dock. Pages swap client-side (lib/router.ts) so the dock
 * and background persist across navigation.
 */
export default function App() {
  const route = useRoute()
  const [ready, setReady] = useState(false)
  const [dataOpen, setDataOpen] = useState(false)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const sync = useSync()
  const { hidden: hideBalances, toggle: toggleHideBalances } = useHideBalances()

  useEffect(() => {
    void Promise.all([seedIfEmpty(), loadPage(route)]).finally(() => setReady(true))
    // Only the first route gates boot; later ones are loaded by navigate().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Delegated, app-lifetime listeners: spring press feedback on every
  // `.press`, and pointer spotlight/tilt on every `.spatial` surface.
  useEffect(() => attachPressSpring(), [])
  useEffect(() => attachSpatialSurfaces(), [])

  // Ctrl+K / Cmd+K opens search from anywhere, including inside a text field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The entrance plays once; after it, pages mount without replaying it.
  useEffect(() => {
    if (!ready) return
    const t = window.setTimeout(() => document.documentElement.removeAttribute('data-intro'), 2600)
    return () => window.clearTimeout(t)
  }, [ready])

  // Warm the other pages once the first one is up, so later navigations are
  // instant — skipped when the browser asks to save data (links still
  // prefetch on hover/focus, and navigate() loads on demand either way).
  useEffect(() => {
    if (!ready) return
    if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1500))
    idle(() => {
      void loadPage('/reports')
      void loadPage('/review')
      void loadPage('/about')
      void loadPage('/')
    })
  }, [ready])

  const Page = getLoadedPage(route)

  return (
    <div className="flex min-h-dvh flex-col">
      <AuroraBackground />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[80] focus:rounded-lg focus:bg-raised focus:px-3 focus:py-2"
      >
        Skip to content
      </a>

      <TopBar
        sync={sync}
        hideBalances={hideBalances}
        onToggleHide={toggleHideBalances}
        onOpenAppearance={() => setAppearanceOpen(true)}
        onOpenData={() => setDataOpen(true)}
        onOpenSearch={() => setPaletteOpen(true)}
      />

      <main id="main" className="relative min-h-dvh flex-1 pb-10">
        {IS_DEMO && <DemoModeBar />}
        {sync.state === 'error' && sync.error && (
          <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8">
            <p role="alert" className="mb-3 rounded-xl border border-over/30 bg-over-soft px-4 py-2.5 text-[13px] text-over">
              {sync.error}
            </p>
          </div>
        )}

        {ready && Page ? (
          <Page onChanged={sync.scheduleSync} userLabel={sync.email ?? null} hideBalances={hideBalances} />
        ) : (
          <BootSkeleton />
        )}
      </main>

      <Footer />

      <FloatingDock onOpenAppearance={() => setAppearanceOpen(true)} onOpenData={() => setDataOpen(true)} />

      {dataOpen && <DataMenuModal onChanged={sync.scheduleSync} onClose={() => setDataOpen(false)} />}
      {appearanceOpen && <AppearanceSheet onClose={() => setAppearanceOpen(false)} />}
      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette hideBalances={hideBalances} onClose={() => setPaletteOpen(false)} />
        </Suspense>
      )}

      <UndoToast onChanged={sync.scheduleSync} />
    </div>
  )
}

/** Shown for the moment it takes IndexedDB and the first page's code to load — the shape of the dashboard, shimmering, rather than a bare "Loading…". */
function BootSkeleton() {
  return (
    <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-4 px-4 pt-4 sm:px-6 lg:grid-cols-12 lg:px-8" aria-busy="true" aria-label="Loading">
      <div className="skeleton h-14 lg:col-span-12" />
      <div className="skeleton h-56 lg:col-span-6 lg:row-span-2" />
      <div className="skeleton h-28 lg:col-span-3" />
      <div className="skeleton h-28 lg:col-span-3" />
      <div className="skeleton h-28 lg:col-span-6" />
      <div className="skeleton h-72 lg:col-span-7" />
      <div className="skeleton h-72 lg:col-span-5" />
    </div>
  )
}
