// GitHub Pages has no SPA rewrite. A demo deep link such as /waxwing/demo/mail/inbox
// therefore arrives here. Hand it to the demo shell; every other miss stays a miss.
;(() => {
  const path = location.pathname
  const marker = '/demo/'
  const at = path.indexOf(marker)
  if (at === -1) return
  const rest = path.slice(at + marker.length)
  sessionStorage.setItem('waxwing-demo-path', `/${rest}${location.search}${location.hash}`)
  location.replace(path.slice(0, at + marker.length))
})()
