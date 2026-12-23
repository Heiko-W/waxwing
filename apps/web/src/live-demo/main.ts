/**
 * GitHub Pages / static live demo. Boots the REAL Waxwing app against an in-browser
 * JMAP store recorded from the Stalwart fixture. Nothing here is imported by the
 * production entry (`src/main.tsx`), so the shipping bundle stays unchanged.
 */

import { createElement, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '../app/App'
import { initAccent } from '../app/accent'
import { loadConfig } from '../app/config'
import { applyBranding, initTheme, loadThemeOverride } from '../app/theme'
import { initI18n } from '../i18n'
import { initInstallCapture } from '../pwa/install/use-install-prompt'
import { initScrollbarMetrics } from '../ui/scrollbar-metrics'
import { initViewportMetrics } from '../ui/viewport-metrics'
import '../ui/global.css'
import { mountDemoBanner } from './banner'
import fixture from './fixture.json'
import { installLiveDemoFetch } from './install'
import { demoBaseHref, resetDemoBrowserState } from './reset'
import type { LiveDemoFixture } from './types'

function applyDemoBase(): void {
  const href = demoBaseHref(window.location)
  let base = document.querySelector('base')
  if (!base) {
    base = document.createElement('base')
    document.head.prepend(base)
  }
  base.setAttribute('href', href)
}

async function boot(): Promise<void> {
  applyDemoBase()
  const restoredPath = sessionStorage.getItem('waxwing-demo-path')
  await resetDemoBrowserState()
  if (restoredPath) {
    const base = demoBaseHref(window.location)
    const next = `${base.replace(/\/$/, '')}${restoredPath.startsWith('/') ? restoredPath : `/${restoredPath}`}`
    window.history.replaceState(null, '', next)
  }
  installLiveDemoFetch(fixture as LiveDemoFixture)

  initInstallCapture()
  const config = await loadConfig()
  loadThemeOverride()
  applyBranding(config)
  initTheme(config.branding.defaultTheme)
  initAccent({ locked: config.branding.accentLocked })
  initScrollbarMetrics()
  initViewportMetrics()
  await initI18n()
  mountDemoBanner()

  const container = document.getElementById('root')
  if (!container) throw new Error('Root container #root is missing from index.html')
  createRoot(container).render(createElement(StrictMode, null, createElement(App, { config })))
}

void boot().catch((error: unknown) => {
  console.error('[waxwing demo] start-up failed', error)
  const container = document.getElementById('root')
  if (!container) return
  container.textContent = 'The demo could not start. Reload the page.'
})
