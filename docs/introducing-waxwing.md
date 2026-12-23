# Introducing Waxwing

Draft text for listing Waxwing on [jmap.io](https://jmap.io/software.html) and for a first
post in the Stalwart community. **Nothing here has been submitted or posted.** The owner
decides if and when to use it.

Read on 2026-12-23: jmap.io asks projects to open a pull request against
[jmapio/jmapio.github.io](https://github.com/jmapio/jmapio.github.io) (the software list
lives in `pages/software.liquid`) or to write to the
[JMAP mailing list](https://groups.google.com/g/jmap-discuss). Stalwart's canonical place
for operator questions is [support.stalw.art](https://support.stalw.art/); GitHub
Discussions, Discord, Matrix and Reddit remain for conversation, and support questions
asked there are pointed at the portal
([Stalwart Labs, May 2026](https://stalw.art/blog/support-portal/)).

Waxwing is v0.26.3, pre-1.0. The listing should say that.

## Trying it, without a public Stalwart

A live demo that signs into a real mailbox needs a public Stalwart and a mailbox someone
is willing to expose. Waxwing has neither, and should not invent either: a shared password
on a real account is a mailbox leak. There is still no public demo mailbox.

On 2026-12-23 the owner decided on a browser live demo with no server of its own.
[PR #113](https://github.com/Heiko-W/waxwing/pull/113) builds it: a separate static build
of the real Waxwing app that plays a recording from the Stalwart test server in the
browser. Changes stay in the tab and are gone after a reload. Calendar, files and Sieve
are hidden in the demo. The project site is to publish it at
<https://heiko-w.github.io/waxwing/demo/>.

The listing drafts below may name that URL, with a note that it is used only after the
demo is published. Do not treat the URL as live until that publication has happened.

## jmap.io listing

Match the fields the software page already uses. Suggested Clients entry:

```yaml
- title: Waxwing
  href: https://heiko-w.github.io/waxwing/
  languages: [TypeScript, React]
  license: AGPLv3
  body: >-
    A serverless webmail client for JMAP, written for Stalwart.
    Static files only — no middleware, no database, no container.
    Stalwart can host it as an Application. Mail, calendar, contacts,
    files and Sieve filters, with offline reading and an offline outbox.
    Pre-1.0.
```

Source and releases: <https://github.com/Heiko-W/waxwing>. The project site is the
homepage already set on the GitHub repository.

After the browser demo is published, the listing may also point at
<https://heiko-w.github.io/waxwing/demo/>. Use that URL only then. It is a recording
played in the browser, not a public mailbox.

A pull request against `pages/software.liquid` is the path the page itself names. This
repository does not open that pull request.

## Stalwart community post

For [support.stalw.art](https://support.stalw.art/), category General, or for a reply on a
thread that asks which webmail people run. Keep the limitations; a post that lists only
strengths is the thing the project site already refuses to be.

---

**Waxwing — a serverless webmail client for Stalwart**

Waxwing is a webmail client that runs entirely in the browser and talks JMAP straight to
Stalwart. It ships as static files: no Node process, no database, no container of its own.
Stalwart can host it as an Application, the same way it hosts its own admin UI, or any
web server can serve the files.

Install on Stalwart 1.0, then restart Stalwart and open `/webmail/`:

```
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

Stalwart 0.16 uses `enabled` rather than `enable`, and `autoUpdateFrequency` rather than
`autoUpdateInterval`. `604800000` is a week. Without that field Stalwart keeps the
downloaded bundle for 90 days
([Stalwart Application](https://stalw.art/docs/ref/object/application/)). The
[deployment guide](https://github.com/Heiko-W/waxwing/blob/main/docs/deployment.md) has
both spellings, how to pin a version, and how to verify the zip (`SHA256SUMS` and
`gh attestation verify`). Do not mount it at `/mail`: Stalwart reserves that prefix.

What it is for: a household or a small organisation that wants mail, calendar, contacts,
files and Sieve filters on the mail server they already run, with nothing extra to patch.
The installed app keeps a local replica, so it opens the mailbox offline, and an outbox
survives a reload. Web Push goes to the browser's push service; there is no Waxwing relay.
Remote content is blocked by default. There is no telemetry.

What it is not, yet: version 1.0. Signed and encrypted mail is recognised and not
verified. Twelve of the fourteen languages were machine-translated and have not been read
by a native speaker. There is no public demo mailbox. Screenshots are on
<https://heiko-w.github.io/waxwing/>. A browser demo of the real app, playing a recording
from the Stalwart test server, is decided and comes with
[PR #113](https://github.com/Heiko-W/waxwing/pull/113); after it is published it belongs
at <https://heiko-w.github.io/waxwing/demo/>. Cached mail is not encrypted at rest; the
sign-in screen has a public-computer mode that removes the cache on sign-out.

Source: <https://github.com/Heiko-W/waxwing>  
Current comparison with Bulwark, including Bulwark Lite:
<https://github.com/Heiko-W/waxwing/blob/main/docs/competitive-analysis-bulwark.md>

---

## Short form

If a listing or a chat message needs two sentences:

> Waxwing is a serverless JMAP webmail client for Stalwart: static files, hosted by
> Stalwart itself or by any web server, with mail, calendar, contacts, files, Sieve
> filters, offline reading and Web Push. It is pre-1.0; the project site is
> https://heiko-w.github.io/waxwing/ and the source is
> https://github.com/Heiko-W/waxwing. After the browser demo is published, it is at
> https://heiko-w.github.io/waxwing/demo/.
