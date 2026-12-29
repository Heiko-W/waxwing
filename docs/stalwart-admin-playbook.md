# Stalwart admin playbook: pin, verify, upgrade, roll back

Copy-ready steps for a Stalwart administrator who serves Waxwing as an Application.
No second web server. Stalwart downloads a zip, unpacks it, and serves it.

This playbook was checked on 2026-12-23 against live servers:

| Server | Image | What was measured |
| --- | --- | --- |
| Stalwart 1.0.0 | `stalwartlabs/stalwart:v1.0.0-alpine` | create, pin, `UpdateApps`, restart, rollback |
| Stalwart 1.3.2 | `stalwartlabs/stalwart:v1.3.2-alpine` | the same sequence; same results |
| Stalwart 1.4.0 | `stalwartlabs/stalwart:v1.4.0-alpine` | the same sequence; same results |
| Stalwart 0.16.27 | `stalwartlabs/stalwart:v0.16.27-alpine` | the same sequence, with the 0.16 field names |

Waxwing's CI gates mail on 1.4.0 and 0.16.27. 1.4.0 is the current Stalwart
release; the Application path matched 1.0.0, and the mail suites are green on
1.4.0 ([`docs/v1-checklist.md`](v1-checklist.md) T3, ADR-052).

Replace `mail.example.com`, `admin:PASSWORD`, and the version strings. The current
release when this was written is **v0.26.3**. Use the version you are installing.

## What Stalwart actually does

Measured, not copied from an older Waxwing guide:

1. **Creating the Application does not download the zip.** `/webmail/` stays 404
   until the next unpack.
2. **Unpack happens** at server start, when the Application object is changed, and
   when an `UpdateApps` action runs. `UpdateApps` is the way to install or switch
   a build without restarting the mail server.
3. **Changing `resourceUrl` does not switch the served build by itself.** The old
   files stay up until unpack. Then Stalwart fetches the new URL.
4. **`UpdateApps` always downloads**, even if the stored bundle has not expired.
   Restart downloads only when there is no stored bundle, or the stored one has
   expired.
5. **Omitting `autoUpdateInterval` does not freeze the version.** The default is
   `7776000000` ms (90 days) on 1.0.0, 1.3.2 and 0.16.27. After that the stored
   copy expires; the next unpack fetches `resourceUrl` again. Nothing polls in the
   background.
6. **`autoUpdateInterval: 0` is refused** (`Invalid duration value`).
7. **Stalwart does not check a checksum or a signature.** It unpacks whatever the
   URL returns. Verify the file yourself before you point the server at it.
8. A failed download leaves the previous unpack in service, if those files are
   still on disk. Set `unpackDirectory` to a persistent path; the default is
   `/tmp`.

On Stalwart 1.x the fields are `enable` and `autoUpdateInterval`. On 0.16 they
are `enabled` and `autoUpdateFrequency`. The JSON below is the 1.x spelling.

## 1. Verify the artefact

Download the **versioned** zip, not `releases/latest`.

```sh
VERSION=v0.26.3
curl -LO "https://github.com/Heiko-W/waxwing/releases/download/${VERSION}/waxwing-stalwart-${VERSION}.zip"
curl -LO "https://github.com/Heiko-W/waxwing/releases/download/${VERSION}/SHA256SUMS"

# Did this file arrive intact?
# --ignore-missing: SHA256SUMS lists three artefacts; you downloaded one.
sha256sum -c SHA256SUMS --ignore-missing

# Was it built by this repository's release workflow, from THIS tag?
# Without --source-ref a rehearsal build from a branch also passes.
gh attestation verify "waxwing-stalwart-${VERSION}.zip" \
  --repo Heiko-W/waxwing \
  --source-ref "refs/tags/${VERSION}"
```

`SHA256SUMS` is unsigned. Anyone who can replace the zip can replace the checksum
file. The attestation is the check that the bytes came from this repository's
release workflow at that tag. Neither check says the code is good. See
[`SECURITY.md`](../SECURITY.md) §4.

Keep the previous version's zip (or at least its URL) before you upgrade. Rollback
is pointing Stalwart back at that zip.

## 2. Pin the version

Point `resourceUrl` at the versioned asset. Do not use
`releases/latest/download/waxwing-stalwart.zip` if you want to choose when a new
release reaches your users.

A long `autoUpdateInterval` does not replace the pin. After expiry, Stalwart
re-fetches whatever `resourceUrl` names. A versioned URL re-fetches the same
release. A `latest` URL re-fetches whatever is newest that day.

```sh
VERSION=v0.26.3

curl -u 'admin:PASSWORD' -X POST https://mail.example.com/jmap/ \
  -H 'Content-Type: application/json' \
  -d "{
    \"using\": [\"urn:ietf:params:jmap:core\", \"urn:stalwart:jmap\"],
    \"methodCalls\": [[\"x:Application/set\", {
      \"create\": {
        \"waxwing\": {
          \"enable\": true,
          \"description\": \"Waxwing webmail\",
          \"resourceUrl\": \"https://github.com/Heiko-W/waxwing/releases/download/${VERSION}/waxwing-stalwart-${VERSION}.zip\",
          \"urlPrefix\": { \"/webmail\": true },
          \"autoUpdateInterval\": 315360000000,
          \"unpackDirectory\": \"/var/lib/stalwart/apps/waxwing\"
        }
      }
    }, \"c1\"]]
  }"
```

`315360000000` is 3650 days. The field cannot be omitted if you meant "never":
omission stores 90 days. `unpackDirectory` must be writable by the user Stalwart
runs as.

Then force the first download. Restarting Stalwart also works; `UpdateApps` does
not take mail down:

```sh
curl -u 'admin:PASSWORD' -X POST https://mail.example.com/jmap/ \
  -H 'Content-Type: application/json' \
  -d '{
    "using": ["urn:ietf:params:jmap:core", "urn:stalwart:jmap"],
    "methodCalls": [["x:Action/set", {
      "create": { "u": { "@type": "UpdateApps" } }
    }, "u1"]]
  }'
```

`UpdateApps` refreshes **every** enabled Application, including Stalwart's own
WebUI. Confirm Waxwing is actually served:

```sh
curl -sI https://mail.example.com/webmail/
curl -sI https://mail.example.com/webmail/inbox
curl -sI https://mail.example.com/webmail/sw.js | grep -i content-type
```

`/webmail/` and a deep link must be `200` with HTML. `sw.js` must be JavaScript.
Then sign in, open a message, and reload that URL.

If the create call fails, see [`docs/deployment.md`](deployment.md#1-stalwart-application-recommended):
`description` is required, the prefix needs a leading slash, and `/mail` is
reserved.

### Air-gapped or no GitHub from the server

Verify the zip on a machine that can reach GitHub. Copy it to the server. Point
`resourceUrl` at a URL the server can fetch, including `file:///var/lib/stalwart/waxwing-stalwart-v0.26.3.zip`.
The file must be readable by the Stalwart user. Keep the `.zip` suffix.

## 3. Upgrade on purpose

1. Read the release notes for the new version.
2. Verify the new zip with both commands in §1. Name the new tag in `--source-ref`.
3. Point `resourceUrl` at the new versioned zip. Keep the old URL written down.
4. Run `UpdateApps` (same call as above).
5. Repeat the three `curl` checks and a sign-in.

Find the Application id if you no longer have it:

```sh
curl -u 'admin:PASSWORD' -X POST https://mail.example.com/jmap/ \
  -H 'Content-Type: application/json' \
  -d '{
    "using": ["urn:ietf:params:jmap:core", "urn:stalwart:jmap"],
    "methodCalls": [["x:Application/get", { "ids": null }, "g1"]]
  }'
```

Then update that id (`APP_ID`):

```sh
NEW=v0.26.3   # the version you verified
APP_ID=...    # from Application/get

curl -u 'admin:PASSWORD' -X POST https://mail.example.com/jmap/ \
  -H 'Content-Type: application/json' \
  -d "{
    \"using\": [\"urn:ietf:params:jmap:core\", \"urn:stalwart:jmap\"],
    \"methodCalls\": [
      [\"x:Application/set\", {
        \"update\": {
          \"${APP_ID}\": {
            \"resourceUrl\": \"https://github.com/Heiko-W/waxwing/releases/download/${NEW}/waxwing-stalwart-${NEW}.zip\"
          }
        }
      }, \"c1\"],
      [\"x:Action/set\", {
        \"create\": { \"u\": { \"@type\": \"UpdateApps\" } }
      }, \"u1\"]
    ]
  }"
```

Changing the URL without `UpdateApps` (or a restart) leaves the previous build
in service. That is useful: you can stage the URL, then switch when you mean to.

## 4. Roll back

Same steps as an upgrade, with the previous versioned URL:

```sh
OLD=v0.26.2    # the version that was working
APP_ID=...

curl -u 'admin:PASSWORD' -X POST https://mail.example.com/jmap/ \
  -H 'Content-Type: application/json' \
  -d "{
    \"using\": [\"urn:ietf:params:jmap:core\", \"urn:stalwart:jmap\"],
    \"methodCalls\": [
      [\"x:Application/set\", {
        \"update\": {
          \"${APP_ID}\": {
            \"resourceUrl\": \"https://github.com/Heiko-W/waxwing/releases/download/${OLD}/waxwing-stalwart-${OLD}.zip\"
          }
        }
      }, \"c1\"],
      [\"x:Action/set\", {
        \"create\": { \"u\": { \"@type\": \"UpdateApps\" } }
      }, \"u1\"]
    ]
  }"
```

Then the same `curl` checks. Users pick up the previous build on the next visit;
the service worker offers a reload and does not swap the app under an open
composer.

Rollback changes the static files. It does not rewind mail on the server. It also
does not rewind a browser's IndexedDB replica; a client that cannot read a newer
cache format would be a release-note item, and none is known for the 0.26 line.

If the previous zip is gone from GitHub, host the copy you kept and point
`resourceUrl` at that file.

## 5. If you deliberately want automatic updates

That is a standing decision to run whatever this project publishes next, in your
users' browsers, against their mailboxes. Stalwart will not verify those later
zips. If you still want it:

- `resourceUrl`: `https://github.com/Heiko-W/waxwing/releases/latest/download/waxwing-stalwart.zip`
- `autoUpdateInterval`: for example `604800000` (seven days)

Expiry still waits for the next unpack. A server that never restarts and never
runs `UpdateApps` stays on the stored bundle until something unpacks again.

## 0.16 field names

On Stalwart 0.16.27 the create body uses `"enabled": true` and
`"autoUpdateFrequency": 315360000000`. `UpdateApps`, versioned URLs, verify,
upgrade and rollback are otherwise the same. Waxwing releases before v0.26.0
cannot be installed on Stalwart 1.x: the zip needs `stalwart-app.json`. Upgrade
Waxwing before migrating the server to 1.x.

## Related

- [`docs/deployment.md`](deployment.md) — reverse proxy, CDN, CSP, `config.json`
- [`docs/v1-checklist.md`](v1-checklist.md) — what 1.0 still requires
- [`SECURITY.md`](../SECURITY.md) §4 — what the checksum and the attestation cover
