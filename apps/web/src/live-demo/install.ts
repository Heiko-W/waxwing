import { createLiveDemoStore, type LiveDemoStore } from './jmap-mock'
import type { LiveDemoFixture } from './types'

function requestUrl(input: RequestInfo | URL): URL {
  if (typeof input === 'string') return new URL(input, window.location.href)
  if (input instanceof URL) return input
  return new URL(input.url, window.location.href)
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase()
  if (typeof input !== 'string' && !(input instanceof URL)) return input.method.toUpperCase()
  return 'GET'
}

async function readBody(input: RequestInfo | URL, init?: RequestInit): Promise<Uint8Array> {
  if (init?.body !== undefined && init.body !== null) {
    if (typeof init.body === 'string') return new TextEncoder().encode(init.body)
    if (init.body instanceof Uint8Array) return init.body
    if (init.body instanceof ArrayBuffer) return new Uint8Array(init.body)
    if (init.body instanceof Blob) return new Uint8Array(await init.body.arrayBuffer())
  }
  if (typeof input !== 'string' && !(input instanceof URL)) {
    return new Uint8Array(await input.arrayBuffer())
  }
  return new Uint8Array()
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function isJmapPath(pathname: string): boolean {
  return (
    pathname.endsWith('/.well-known/jmap') ||
    pathname.endsWith('/jmap/session') ||
    pathname === '/jmap' ||
    pathname === '/jmap/' ||
    pathname.includes('/jmap/')
  )
}

function eventSourceResponse(): Response {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(': demo\n\n'))
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
  })
}

export function installLiveDemoFetch(fixture: LiveDemoFixture): LiveDemoStore {
  const store = createLiveDemoStore(fixture)
  const original = window.fetch.bind(window)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = requestUrl(input)
    if (url.origin !== window.location.origin || !isJmapPath(url.pathname)) {
      return original(input, init)
    }

    const method = requestMethod(input, init)
    const authenticated = true

    if (
      method === 'GET' &&
      (url.pathname.endsWith('/.well-known/jmap') || url.pathname.endsWith('/jmap/session'))
    ) {
      return jsonResponse(store.sessionDocument(window.location.origin, authenticated))
    }

    if (method === 'GET' && url.pathname.includes('/jmap/eventsource')) {
      return eventSourceResponse()
    }

    if (method === 'GET' && url.pathname.includes('/jmap/download/')) {
      const parts = url.pathname.split('/').filter(Boolean)
      const blobId = decodeURIComponent(parts[parts.indexOf('download') + 2] ?? '')
      const blob = store.download(blobId)
      if (!blob) return new Response('not found', { status: 404 })
      const copy = new Uint8Array(blob.bytes.byteLength)
      copy.set(blob.bytes)
      return new Response(copy, {
        status: 200,
        headers: { 'Content-Type': blob.type },
      })
    }

    if (method === 'POST' && url.pathname.includes('/jmap/upload/')) {
      const bytes = await readBody(input, init)
      const type =
        (init?.headers && new Headers(init.headers).get('Content-Type')) ||
        (typeof input !== 'string' && !(input instanceof URL)
          ? input.headers.get('Content-Type')
          : null) ||
        'application/octet-stream'
      return jsonResponse(store.upload(bytes, type))
    }

    if (method === 'POST' && (url.pathname.endsWith('/jmap') || url.pathname.endsWith('/jmap/'))) {
      const bytes = await readBody(input, init)
      const body = JSON.parse(new TextDecoder().decode(bytes)) as {
        methodCalls?: [string, Record<string, unknown>, string][]
        createdIds?: Record<string, string>
      }
      return jsonResponse(store.handleApi(body))
    }

    return original(input, init)
  }

  return store
}
