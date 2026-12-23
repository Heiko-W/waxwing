import i18next from 'i18next'

const BANNER_ID = 'waxwing-live-demo-banner'

export function mountDemoBanner(): void {
  if (document.getElementById(BANNER_ID)) return
  const banner = document.createElement('div')
  banner.id = BANNER_ID
  banner.setAttribute('role', 'status')
  banner.style.cssText = [
    'position:sticky',
    'top:0',
    'z-index:1000',
    'padding:0.55rem 1rem',
    'background:#2761c4',
    'color:#fff',
    'font:600 0.9rem/1.4 system-ui,sans-serif',
    'text-align:center',
  ].join(';')
  const paint = () => {
    banner.textContent = i18next.t('liveDemo.banner', {
      user: 'alice@waxwing.test',
    })
  }
  paint()
  i18next.on('languageChanged', paint)
  document.body.prepend(banner)
}
