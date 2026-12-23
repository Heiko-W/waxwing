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
on a real account is a mailbox leak, and a fake JMAP server is a second implementation
that will drift.

The honest public demo is fixture data in the client. Bulwark already does this at
[demo.bulwarkmail.org](https://demo.bulwarkmail.org): sample mail, calendar, contacts and
files, any login, nothing saved or sent, reload starts over
([demo mode](https://bulwarkmail.org/docs/getting-started/demo-mode)). Until Waxwing has
the same kind of mode, the try-it surface is the
[project site](https://heiko-w.github.io/waxwing/) with screenshots, plus install on the
operator's own Stalwart. The texts below do not promise a demo URL.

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
          "urlPrefix": { "/webmail": true }
        }
      }
    }, "c1"]]
  }'
```

Stalwart 0.16 uses `enabled` rather than `enable`. The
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
by a native speaker. There is no public demo mailbox — screenshots are on
<https://heiko-w.github.io/waxwing/>. Cached mail is not encrypted at rest; the sign-in
screen has a public-computer mode that removes the cache on sign-out.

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
> https://github.com/Heiko-W/waxwing.
