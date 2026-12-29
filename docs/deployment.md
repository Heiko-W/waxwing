# Deploying Waxwing

Waxwing is a **static** application: HTML, JavaScript, CSS and a service worker. There is no
Waxwing server, no database and no backend to run. Everything it does, it does in the browser
against your JMAP server.

That makes deployment easy in one way and awkward in another. Easy: any web server can host
it. Awkward: a browser will not let a page at one origin talk to a server at another unless
that server says so, and **Stalwart does not say so by default** (measured against v0.16.x —
see [Cross-origin](#3-cdn-or-separate-web-server-cross-origin) below). So the deployment
question is really an *origin* question, and the three options below are three answers to it.

| | Same origin? | Needs Stalwart config? | Best for |
| --- | --- | --- | --- |
| [1. Stalwart Application](#1-stalwart-application-recommended) | yes | one JMAP call | almost everyone |
| [2. Reverse proxy](#2-reverse-proxy-same-origin) | yes | no | you already run nginx/Caddy |
| [3. CDN / separate host](#3-cdn-or-separate-web-server-cross-origin) | **no** | `usePermissiveCors` | a CDN you already pay for |

**In a hurry?** [One command](#the-whole-installation-in-one-command) installs Waxwing on
Stalwart. To pin a version, verify the zip, upgrade on purpose and roll back, use the
[admin playbook](stalwart-admin-playbook.md). The rest of this page is for everyone else.

Releases live at
[github.com/Heiko-W/waxwing/releases](https://github.com/Heiko-W/waxwing/releases). You can
also build them yourself from a clean checkout with `pnpm install && pnpm release` — the same
script the release workflow runs, so the output is the same shape.

---

## 1. Stalwart Application (recommended)

Stalwart can serve a static bundle from its own origin. Nothing else has to exist — no
second web server, no proxy, no CORS — and the app and the JMAP endpoint are same-origin by
construction.

### The whole installation, in one command

Stalwart fetches the app itself, straight from GitHub. Nothing to download, nothing to unpack,
nothing to host:

```sh
curl -u 'admin:PASSWORD' -X POST https://mail.example.com/jmap/ \
  -H 'Content-Type: application/json' \
  -d '{
    "using": ["urn:ietf:params:jmap:core"],
    "methodCalls": [["x:Application/set", {
      "create": {
        "waxwing": {
          "enable": true,
          "description": "Waxwing webmail",
          "resourceUrl": "https://github.com/Heiko-W/waxwing/releases/latest/download/waxwing-stalwart.zip",
          "urlPrefix": { "/webmail": true },
          "autoUpdateInterval": 604800000
        }
      }
    }, "c1"]]
  }'
```

This is the Stalwart **1.x** spelling; on 0.16 the fields are `enabled` and `autoUpdateFrequency`
([the differences, in one table](#stalwart-10-and-016)).

Creating the Application does not download the zip. Run `UpdateApps`, or restart Stalwart,
then open `https://mail.example.com/webmail/` and sign in. That is the installation.
[`UpdateApps`](stalwart-admin-playbook.md) is the path that does not restart the mail server.

### …and it can keep itself up to date

The two fields that do it:

- **`resourceUrl` points at `releases/latest/download/`**, whose asset name never changes.
  Every release publishes `waxwing-stalwart.zip` alongside the versioned
  `waxwing-stalwart-vX.Y.Z.zip`, precisely so this URL keeps resolving.
- **`autoUpdateInterval`** is milliseconds. `604800000` is a week; use `86400000` for daily.
  (Stalwart 0.16 names it `autoUpdateFrequency`.)

Stalwart does **not** poll on that cycle. It stores the downloaded bundle and treats it as
stale after the interval. The next unpack — server start, a change to the Application, or
`UpdateApps` — then fetches `resourceUrl` again. Measured on 1.0.0, 1.3.2 and 0.16.27:
omitting the field stores **90 days** (`7776000000`), not "never". `0` is refused.

So a Waxwing release can reach your users without you doing anything, once something unpacks
again. That is a standing decision to run whatever this project publishes next. **To pin a
version**, point `resourceUrl` at
`…/download/v0.26.3/waxwing-stalwart-v0.26.3.zip`. The
[admin playbook](stalwart-admin-playbook.md) is the copy-ready sequence, including rollback.

Users are not interrupted by an update. The service worker installs the new build in the
background and Waxwing offers a reload; nobody loses a half-written message.

### Verifying what you installed

Auto-update means your server fetches a file you have not personally checked, which is worth
being deliberate about. There are two checks and they answer **different** questions.

**1. Did the file arrive intact?** Every release carries `SHA256SUMS`:

```sh
curl -LO https://github.com/Heiko-W/waxwing/releases/latest/download/waxwing-stalwart.zip
curl -LO https://github.com/Heiko-W/waxwing/releases/latest/download/SHA256SUMS
sha256sum -c SHA256SUMS --ignore-missing
```

The versioned and unversioned zips are byte-identical — the release script copies rather than
re-packs, and refuses to publish if their hashes differ — so checking one checks the other.

**2. Was it built here?** `SHA256SUMS` cannot tell you that: it is unsigned, and whoever can
replace the zip can replace the checksum file next to it. Releases therefore carry a
Sigstore-signed build-provenance attestation, made by the GitHub runner's own identity:

```sh
gh attestation verify waxwing-stalwart.zip --repo Heiko-W/waxwing \
  --source-ref refs/tags/v0.26.3
```

**Give `--source-ref`, and name the tag you are installing.** Without it the check passes for
anything this workflow built from *any* ref, branches included — and branch builds exist, because
the workflow is dispatched as a rehearsal on purpose. With it, a rehearsal artefact is rejected:
`expected SourceRepositoryRef to be refs/tags/v0.26.3, got refs/heads/main`.

It then passes only for a file built by this repository's release workflow, from that tag. It starts with v0.10.0 — on the v0.9.0 assets it reports "no attestations found",
which is the truthful answer and not a tampering signal.

Neither check says the code is *good*; both say where it came from. See
[`SECURITY.md`](../SECURITY.md) §4.

**If you would rather not accept future builds sight unseen**, do not use
`releases/latest/download/`. That URL is a standing decision to run whatever this project
publishes next, in your users' browsers, against their mailboxes. Pin instead:

```jsonc
"resourceUrl": "https://github.com/Heiko-W/waxwing/releases/download/v0.26.3/waxwing-stalwart-v0.26.3.zip"
```

Omitting `autoUpdateInterval` does not freeze that pin: after 90 days the stored bundle
expires and the next unpack fetches the URL again. A versioned URL re-fetches the same
release. Then upgrading is a deliberate act: verify the new artefact with both checks above,
change the URL, run `UpdateApps` (or restart). Or go further and host the zip yourself —
download it, verify it, put it on your own server and point `resourceUrl` there. Everything
above still works; only the fetch moves. The full copy-ready sequence is the
[admin playbook](stalwart-admin-playbook.md).

### Installing from a file instead

If your Stalwart cannot reach GitHub, `resourceUrl` takes any HTTP URL it *can* reach —
including one on your own network. It does not have to be HTTPS and does not have to be
public. Keep the `.zip` extension; Stalwart keys off it.

**Verified end to end** against a clean Stalwart v0.16.14 with the real release artefact:
`/webmail/` serves the app, `/webmail/inbox` serves it too (deep-link reload), `sw.js` arrives
as `application/javascript` and `manifest.json` as `application/json`.

Four details in that body are load-bearing, and three of them were wrong in this guide until
they were probed against a live server:

- **`description` is REQUIRED.** Omit it and the call answers
  `validationFailed / {"type":"Required","property":"description"}` — nothing more. It appears
  in no documentation we could find.
- **`urlPrefix` takes a LEADING SLASH**: `{"/webmail": true}`. Stalwart's own WebUI registers
  `{"/admin": true, "/account": true}`. Without the slash the call is accepted without
  complaint and the mount does not work — the worst of both.
- **Do not use `/mail`.** It is reserved: the Application registers, Stalwart fetches the
  archive, and every path under it 404s silently — no log line, nothing unpacked. The same
  artefact under `/webmail` works. (This cost a day; it is recorded as B43.)
- **Stalwart fetches the archive at unpack**, not when you register it. Unpack runs at
  startup, when the Application object is changed, and when `UpdateApps` runs. Creating the
  object leaves `/webmail/` at 404 until one of those happens.
- **`resourceUrl` keeps its `.zip` extension.** Stalwart fetches it with a 60 s timeout and
  refuses bundles over 100 MiB (Waxwing's is well under 1 MiB).
- **`autoUpdateInterval`** defaults to 90 days if omitted. It is how long the stored bundle
  is kept, not a background poll. `UpdateApps` always downloads, interval or not.

**Step 3 — open `https://mail.example.com/webmail/`.** Waxwing finds the JMAP session document
at the same origin and you sign in.

### Stalwart 1.4 and 0.16

Waxwing runs on both. The 1.x line is tested at 1.4.0; 1.0 introduced the differences below.
The server side differs in six places that matter to a deployer — each **measured** on a
fixture of 0.16.27 and 1.0.0, not read off a changelog:

| | Stalwart 0.16 | Stalwart 1.0 and later |
| --- | --- | --- |
| Application: switch | `enabled` | `enable` |
| Application: re-fetch cycle | `autoUpdateFrequency` (ms), default 90 days if omitted | `autoUpdateInterval` (ms), default 90 days if omitted |
| What the bundle must contain | `index.html` | `index.html` **and `stalwart-app.json`** — without it the server logs *"Application bundle does not contain a manifest"* and serves nothing, while `UpdateApps` still reports success |
| OAuth client | any `client_id` is taken (Waxwing sent `waxwing`) | an unknown client is refused with *"Unknown client id"* |
| Looking up other users (sharing, recipient suggestions) | on | **off** until `Sharing.allowDirectoryQueries` is set |
| OAuth sessions after the server was migrated from 0.16 | — | tokens are not migrated: users sign in again |

**The bundle.** Waxwing's release zip carries `stalwart-app.json` and `oauth-client.json` from
v0.26 on. Releases before that **cannot be installed on a 1.0 server** — `waxwing-stalwart.zip` under
`releases/latest/` is the one to point at, and with `autoUpdateInterval` set an existing
installation picks the new build up on its own. **Upgrade Waxwing first, then the server**: a server
migrated while it still holds the old bundle comes up with no webmail until the next fetch.

**OAuth sign-in.** Nothing to configure when Waxwing is served as an Application on the server's own
hostname over HTTPS: the server recognises the bundle by its `oauth-client.json`, and the app derives
the same client id (`https://mail.example.com/webmail/oauth-client.json`) from where it is mounted.
Everywhere else — the reverse-proxy and CDN deployments, a different hostname, or plain HTTP — the
server does not recognise the app and has to be told, with an `OAuthClient` whose id and redirect are
the two strings the app derives from its own address:

```sh
curl -u 'admin:PASSWORD' -X POST https://mail.example.com/jmap/ \
  -H 'Content-Type: application/json' \
  -d '{
    "using": ["urn:ietf:params:jmap:core", "urn:stalwart:jmap"],
    "methodCalls": [["x:OAuthClient/set", {
      "create": {
        "waxwing": {
          "clientId": "https://webmail.example.com/oauth-client.json",
          "description": "Waxwing webmail",
          "redirectUris": { "https://webmail.example.com/oauth/callback": true },
          "scopes": {
            "mail": true,
            "contacts": true,
            "calendars": true,
            "files": true,
            "security": true,
            "settings": true
          }
        }
      }
    }, "c1"]]
  }'
```

On Stalwart 1.0.0 a registered client used `firstParty: true` for full account permissions.
From 1.0.3 that field is gone: an empty `scopes` set may request only sign-in, and mail is
refused. The four service scopes are what mail, contacts, calendars and files need;
`security` and `settings` put the **Security** section (app passwords, language of server
messages) back on the session. Waxwing asks for those six and does not ask for `full`.
Stalwart shows the user a consent screen once per sign-in.

**Directory queries.** On 0.16 any user could look up any other; 1.0 turned that off. With it off,
`Principal/query` answers *"The administrator has disabled directory queries."* — so the people
picker in every share dialog finds nobody, and the composer's colleague suggestions stay empty
(Waxwing treats the refusal as "no suggestions", and says so in the share dialogs). Switch it on
if you want sharing between accounts on the server:

```sh
curl -u 'admin:PASSWORD' -X POST https://mail.example.com/jmap/ \
  -H 'Content-Type: application/json' \
  -d '{
    "using": ["urn:ietf:params:jmap:core", "urn:stalwart:jmap"],
    "methodCalls": [
      ["x:Sharing/set", { "update": { "singleton": { "allowDirectoryQueries": true } } }, "c1"],
      ["x:Action/set", { "create": { "r": { "@type": "ReloadSettings" } } }, "c2"]
    ]
  }'
```

Stalwart's documentation advises this only in a controlled environment: the directory it exposes
includes every account on the server. A server that hosts unrelated tenants should leave it off.

### What Stalwart rewrites, and why the app depends on it

The built `index.html` contains the literal token `<base href="/">`. Stalwart rewrites *that
exact string* to `<base href="/webmail/">` when it serves the bundle under a prefix. Everything
else in the app resolves relatively through `document.baseURI` — the asset URLs, the service
worker's scope, the manifest's `start_url`, the offline navigation fallback.

If that token is missing or written differently (single quotes, a non-root path), a deep-link
reload under `/webmail/inbox/…` resolves `./assets/*` against the route path and the app fails
to load — while the first visit works fine, which makes it a confusing thing to debug. The
release script asserts the token is present; you should not need to think about it.

### Fonts and the manifest

Stalwart serves `.webmanifest` and `.woff2` as `application/octet-stream`, which browsers
refuse. Waxwing therefore ships its PWA manifest as **`manifest.json`** and uses no
self-hosted `.woff2`. Nothing to configure — noted because it looks like an oversight
otherwise.

---

## 2. Reverse proxy (same origin)

If you already run nginx, Caddy or Traefik in front of Stalwart, serve Waxwing's static files
from the same hostname. Same-origin again, so no CORS, and you keep full control of caching
and headers.

Unpack **`waxwing-web-vX.Y.Z.tar.gz`** into a document root (it has no leading directory):

```sh
mkdir -p /srv/waxwing && tar -xzf waxwing-web-v0.26.3.tar.gz -C /srv/waxwing
```

### nginx

```nginx
server {
    server_name mail.example.com;

    # Stalwart first — these paths belong to the server, not to the app. ALL of them:
    # `/jmap/` and `/.well-known/` carry JMAP AND the OAuth discovery document, and `/auth/`,
    # `/login`, `/api/`, `/logo` and `/ui-` carry the rest of the OAuth flow — which is the DEFAULT
    # sign-in button (`auth: ["oauth", "basic"]`). See "Why these paths and not three" below
    # before shortening this list.
    # `proxy_buffering off` is REQUIRED, not tuning: /jmap/eventsource/ is the live channel,
    # and with nginx's default buffering the response never reaches the browser at all.
    location /jmap/  { proxy_pass http://127.0.0.1:8080; proxy_set_header Host $host;
                       proxy_buffering off; proxy_read_timeout 1h; }
    location /auth/  { proxy_pass http://127.0.0.1:8080; proxy_set_header Host $host; }
    location /.well-known/ { proxy_pass http://127.0.0.1:8080; proxy_set_header Host $host; }
    location /login  { proxy_pass http://127.0.0.1:8080; proxy_set_header Host $host; }
    location /api/   { proxy_pass http://127.0.0.1:8080; proxy_set_header Host $host; }
    location /logo   { proxy_pass http://127.0.0.1:8080; proxy_set_header Host $host; }
    location /ui-    { proxy_pass http://127.0.0.1:8080; proxy_set_header Host $host; }
    location /calfeed/ { proxy_pass http://127.0.0.1:8080; proxy_set_header Host $host; }

    # …then the app. `try_files` sends unknown paths to index.html so a deep-link
    # RELOAD (/mail/inbox/abc) is served by the app rather than 404ing.
    root /srv/waxwing;
    location / { try_files $uri $uri/ /index.html; }

    # The service worker must not be cached, or a released update can take a week to reach
    # anyone. The hashed assets can be cached forever, because their names change.
    #
    # Set through a `map` rather than `add_header` in each location, and that is not style —
    # see the inheritance note below. Put the map at http{} level, outside this server block:
    #
    #   map $uri $waxwing_cache_control {
    #       default                    "";
    #       ~^/sw\.js$                  "no-cache";
    #       ~^/config\.json$            "no-cache";
    #       ~^/theme\.css$              "no-cache";
    #       ~^/manifest\.json$          "no-cache";
    #       ~^/branding/                "no-cache";
    #       ~^/assets/                 "public, max-age=31536000, immutable";
    #   }
    #
    # An empty value emits no header at all, so ordinary documents are unaffected.
    # The five `no-cache` entries are exactly the files you may edit in place without a rebuild
    # (see "Why five files and not two" below); the hashed assets under /assets/ are the only
    # ones safe to cache forever.
    add_header Cache-Control $waxwing_cache_control always;
}
```

**Why the cache headers go through a `map` and not into three `location` blocks.** nginx
inherits `add_header` from an outer level only while the current level declares **no**
`add_header` of its own — one directive anywhere in a `location` block drops *every* inherited
header, and `always` does not change that (it governs error responses, not inheritance). The
earlier form of this recipe had a `Cache-Control` in each of the three blocks, so the security
headers added in [§7](#7-content-security-policy) — `X-Content-Type-Options`, `Referrer-Policy`
and the pinned CSP — silently did not apply to `/sw.js`, `/config.json` or `/assets/*`. Losing
`nosniff` on `/assets/` and `/config.json` is the part that matters. `curl -I` on an asset URL
is how you check it, and it is worth doing once after any change to this file.

Measured against nginx 1.29 (alpine), serving this exact configuration:

| path             | old recipe            | with the `map`              |
| ---------------- | --------------------- | --------------------------- |
| `/`              | `nosniff` ✓           | `nosniff` ✓                 |
| `/assets/app.js` | `nosniff` **missing** | `nosniff` ✓ + `immutable` ✓ |
| `/sw.js`         | `nosniff` **missing** | `nosniff` ✓ + `no-cache` ✓  |
| `/config.json`   | `nosniff` **missing** | `nosniff` ✓ + `no-cache` ✓  |

One caveat worth knowing: `map` reads `$uri`, which `try_files` rewrites — so a request for a
file that does NOT exist falls through to `/index.html` and is treated as a document. That is the
right answer (a missing asset must not be cached as immutable), but it is why a typo in a path
shows up as a missing cache header rather than as an error.

**Why `proxy_buffering off` is in that block and not offered as a tuning tip.** The live channel
is `/jmap/eventsource/`, a response that never ends. With nginx's default buffering the browser
does not get a *late* update — it gets **no response header at all**; measured against a real
Stalwart, nothing after 12 seconds, where the direct connection answers 200 in under a
millisecond. Waxwing then falls back to a 60-second polling sweep, so the deployment looks like it
works and is simply always a minute stale. This page used to describe that as "delays every push
until the buffer fills … if live updates feel late", which is both the wrong mechanism and the
wrong severity. `proxy_read_timeout 1h` keeps nginx from cutting the idle stream at its 60-second
default.

### Caddy

```caddy
mail.example.com {
    # The same Stalwart paths as the nginx block, for the same reason.
    handle /jmap/* { reverse_proxy 127.0.0.1:8080 }
    handle /auth/* { reverse_proxy 127.0.0.1:8080 }
    handle /.well-known/* { reverse_proxy 127.0.0.1:8080 }
    handle /login* { reverse_proxy 127.0.0.1:8080 }
    handle /api/* { reverse_proxy 127.0.0.1:8080 }
    handle /logo* { reverse_proxy 127.0.0.1:8080 }
    handle /ui-* { reverse_proxy 127.0.0.1:8080 }
    handle /calfeed/* { reverse_proxy 127.0.0.1:8080 }
    handle {
        root * /srv/waxwing
        # Editable without a rebuild — never let a browser hold an old copy.
        @editable path /config.json /theme.css /manifest.json /sw.js /branding/*
        header @editable Cache-Control "no-cache"
        # Content-hashed: the name changes when the bytes do.
        header /assets/* Cache-Control "public, max-age=31536000, immutable"
        try_files {path} /index.html
        file_server
    }
}
```

**Why these paths and not three.** Waxwing's default `config.json` puts OAuth first
(`auth: ["oauth", "basic"]`), so the prominent "Sign in" button on the sign-in screen is the
OAuth one. That flow starts with an RFC 8414 discovery request to
`<origin>/.well-known/oauth-authorization-server`, and Stalwart answers it with
`authorization_endpoint: /login`, `token_endpoint: /auth/token` and
`registration_endpoint: /auth/register`. With only `/.well-known/jmap` proxied, the discovery
request falls through `try_files` to `index.html`, the OAuth library gets HTML where it expects
JSON, and the button fails with "the server offers no secure sign-in". Even past that, the
redirect to `/login` would load the Waxwing SPA instead of Stalwart's login page, and that page's
POST to `/api/auth` would land in the SPA fallback as well. `/logo` is what Stalwart's login page
rendered on 0.16. From 1.3 the login page loads `/ui-<hash>.js`, `/ui-<hash>.css` and
`/ui-l10n-…`; without `/ui-` that script never arrives, the form submits as a plain GET, and
OAuth stops on the login screen. An account with a second factor cannot sign in at all on that
deployment, because Stalwart accepts a second factor only over OAuth. From 1.4, `/calfeed/` is
the public ICS address of a published calendar link; a reverse proxy that does not forward it
answers subscribers with the app shell.

This is the same path set the project's own dev proxy and E2E mount server use
(`apps/web/vite.config.ts`, `e2e/mount-server.mjs`), verified against Stalwart v0.16.11 and
v1.3.2, and `scripts/deployment-doc.test.ts` fails if the two drift apart. If you do not want to proxy
Stalwart's OAuth flow, that is a legitimate choice — then set `auth: ["basic"]` in `config.json`
so the password form is the primary and only offer, rather than leaving users a button that
cannot work.

One nginx caveat on the wider `/.well-known/` prefix: if the same host answers ACME challenges
from the docroot, keep a more specific `location /.well-known/acme-challenge/ { root …; }` —
nginx picks the longest matching prefix, so that block still wins.

**Why five files and not two.** `sw.js` and `config.json` were the only two the cache recipe
protected, but they are not the only two a hoster edits in place. `theme.css`, `manifest.json`
and everything under `branding/` are deployment files by design: the service worker never
precaches them (`NEVER_PRECACHE` in `apps/web/src/pwa/sw-routes.ts`) precisely so a rebrand is
not pinned to the release that built it, and `theming.md` tells the operator to "edit them in
place and reload". Without a `Cache-Control` header, though, a browser is free to reuse a stored
copy heuristically from `Last-Modified` (RFC 9111 §4.2.2) — and the worker's `NetworkFirst`
`fetch()` goes through that same HTTP cache. An edited `theme.css` or a replaced logo can
therefore stay stale for days for returning users, while the operator looks for the bug in the
service worker.

### Serving from a subdirectory

The `<base href="/">` token described above is written for a root mount. Serving the app at
`https://example.com/webmail/` means editing that one line in `index.html`:

```html
<base href="/webmail/" />
```

Do this **before** the first load, and re-do it after every upgrade. The service worker's
scope is derived from it, so changing it later leaves a worker registered at the old scope.

---

## 3. CDN or separate web server (cross-origin)

Waxwing on `app.example.com`, Stalwart on `mail.example.com`. This is the option with a real
trade-off, and it is worth stating plainly before you choose it.

**Measured against Stalwart v0.16.11 with default configuration:** no route emits any
`Access-Control-Allow-*` header. `/jmap/`, `/jmap/eventsource/`, `/jmap/ws`, `/jmap/session`
and `/auth/token` all answer an OPTIONS preflight with `204` and zero CORS headers. A browser
therefore blocks every cross-origin call Waxwing makes, including the SSE reader. **Waxwing
will not work cross-origin without server configuration.** It will look like a hung sign-in.

Two ways out:

**a. `usePermissiveCors` on Stalwart.** It emits permissive CORS headers on the JMAP routes.
Understand what it permits: *any* origin may make credentialed requests to your mail server.
A malicious page in a tab your user has open can then talk to Stalwart with their session.
Waxwing itself has no way to narrow this — it is the server's decision. Consider it acceptable
only where you also control what your users' browsers load.

**b. A CORS-adding reverse proxy in front of Stalwart**, echoing exactly one origin:

```nginx
add_header Access-Control-Allow-Origin "https://app.example.com" always;
add_header Access-Control-Allow-Credentials "true" always;
add_header Access-Control-Allow-Headers "authorization,content-type" always;
if ($request_method = OPTIONS) { return 204; }
```

This is strictly better than (a) — one named origin instead of all of them — and is the
recommended form if you must go cross-origin at all.

**Our recommendation is option 1 or 2.** Cross-origin buys you a CDN's edge cache for about
400 KB of static files, at the cost of loosening your mail server's origin policy. That is
rarely a good trade.

---

## Configuration

`config.json` sits next to `index.html` and is read at startup, so a hoster can change it
**without rebuilding**. Every key is optional — the shipped file is the full set with its
defaults, and a deployment that only needs to point somewhere else can be three lines:

```json
{
  "server": { "sessionUrl": "https://mail.example.com/.well-known/jmap" }
}
```

`null` (the shipped value) means same-origin `/.well-known/jmap`, which is what both
recommended deployments produce — so most installations need not set this at all.

**[`configuration.md`](configuration.md) is the full reference**, key by key, with the ranges
and the reasoning. [`theming.md`](theming.md) covers branding, `theme.css` and the replaceable
assets.

Keep `config.json` out of long-lived caches (the nginx block above does). Otherwise a change
here reaches returning users whenever their cache happens to expire.

## Content Security Policy

Waxwing ships its own CSP as a `<meta http-equiv="Content-Security-Policy">` in `index.html`,
so **every deployment has one** — including the Stalwart Application path, where you never
touch a web server. Nothing below is required to make the app safe; it is what a deployment can
add on top.

### A response header can only tighten it — never loosen it

This is the part that surprises people, and it is the opposite of what "the header overrides the
meta tag" would suggest. CSP3 enforces multiple policies **independently**: a resource has to
satisfy *all* of them, so the effective policy is the intersection (verified in Chromium).
Consequences, both directions:

- You **can** narrow `connect-src`, or add a directive the `<meta>` policy does not name.
- You **cannot** widen anything. If a future Waxwing release ships a CSP that is too strict for
  your setup, a response header will not repair it — the only fixes are editing the `index.html`
  you serve, or an upstream release.

The practical trap: **do not restate the whole policy in the header.** Any fetch directive you
omit from a policy falls back to that policy's `default-src`, so a header reading
`default-src 'self'; connect-src …` silently forbids the `data:`/`blob:` images and the frames
the app's own policy permits — and the app breaks in ways that look like a caching bug. A header
that names **only** the directives it wants to change, with no `default-src`, leaves every other
directive to the `<meta>` policy and is the form that keeps working across upgrades.

### The two things only a header can do

`frame-ancestors` is not permitted in a `<meta>` policy at all, and `connect-src` cannot be
pinned at build time because the JMAP origin comes from runtime `config.json`. So:

**nginx** — add to the `server` block from [§2](#2-reverse-proxy-same-origin):

```nginx
add_header Content-Security-Policy "connect-src 'self' https://mail.example.com wss://mail.example.com; frame-ancestors 'self'" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "no-referrer" always;
```

These sit at `server` level and reach every path only because §2 keeps its `location` blocks free
of `add_header` — see the inheritance note there. If you add one to a `location` block later,
these three stop applying to that path, with no warning and no error.

**Caddy** — inside the `handle` block that serves the app:

```caddy
header {
    Content-Security-Policy "connect-src 'self' https://mail.example.com wss://mail.example.com; frame-ancestors 'self'"
    X-Content-Type-Options "nosniff"
    Referrer-Policy "no-referrer"
}
```

Both list `wss:` explicitly, and **for a browser deployment that is unnecessary** — the entry is
harmless, so it is left in rather than churned, but the reason given here was wrong.

Waxwing's live channel in a browser is **SSE**, not a JMAP WebSocket. `engine.ts` allowlists
`['sse', 'polling']` and deliberately excludes WebSocket: a browser cannot set `Authorization` on a
WS upgrade and Stalwart offers no token fallback, so RFC 8887 can never authenticate here (decision
D2 at G1, ADR-005 — and the allowlist is a *restriction* rather than a `prefer`, so that a failing
SSE never strands the session on a transport that is terminal by construction). SSE is an ordinary
`fetch`, governed by the `https://` entry beside it.

So there is no "disabled WebSocket push" setting to correspond to dropping `wss://` — that
sentence described a switch this app does not have.

### What narrowing `connect-src` actually buys

Less than it looks, and it is worth knowing before you count on it. It stops a hypothetical
injected script from `fetch()`ing your users' mail to an attacker's server. It does **not** stop
that script exfiltrating: no shipped browser implements `navigate-to`, so `window.location`, a
form submission or a generated link still reaches any origin, and `form-action 'self'` only
covers the second of those. Narrowing `connect-src` raises the cost of an attack; it is not a
boundary. The boundary is `script-src 'self'` in the app's own policy.

### The Stalwart Application path cannot do this today

Stalwart serves the zip's contents directly and exposes no hook for adding response headers to
an Application's routes. On that path the `<meta>` policy is the entire policy: `frame-ancestors`
is unset and `connect-src` stays `'self' https: wss:`. If either matters to you, put a reverse
proxy in front ([§2](#2-reverse-proxy-same-origin)) and add the headers there, or edit the
`<meta>` tag in the `index.html` inside the zip before you host it yourself — and re-do that edit
on every upgrade, which is the usual reason not to.

## Upgrading

1. Publish the new artefact.
2. Stalwart Application: re-`set` the `resourceUrl`, then `UpdateApps` (or restart). Changing
   the URL alone leaves the previous build in service until unpack. Reverse proxy: unpack
   over the docroot. Rollback is the same steps with the previous versioned URL — see the
   [admin playbook](stalwart-admin-playbook.md).
3. Users get the update on their next visit. The service worker installs in the background
   and Waxwing offers a reload — it does not swap the app out from under someone mid-message.

Asset filenames are content-hashed, so an old page never loads a new chunk by accident.

## Verifying a deployment

```sh
# The session document must be reachable from the app's origin.
curl -sI https://mail.example.com/.well-known/jmap

# OAuth discovery must answer with JSON from STALWART, not with the app's index.html.
# This is the request behind the primary "Sign in" button; a `content-type: text/html`
# here means the reverse proxy is missing the OAuth paths and that button is dead.
curl -s https://mail.example.com/.well-known/oauth-authorization-server | head -c 200

# index.html must be served for a deep link, not a 404.
curl -sI https://mail.example.com/webmail/inbox

# The service worker must be served as JavaScript, not octet-stream.
curl -sI https://mail.example.com/webmail/sw.js | grep -i content-type

# The files a hoster edits in place must not be cacheable.
for f in config.json theme.css manifest.json sw.js; do
  curl -sI "https://mail.example.com/$f" | grep -i cache-control
done
```

Then sign in, open a message, and reload the page while it is open. That last step is the one
that catches a broken `<base href>`, and it is the failure mode most likely to reach a user
before it reaches you.
