# Accounts and practice progress

My practice opens after sign-in. It puts the latest unfinished published scene
first, lists practice history and bookmarked scenes, and lets the learner set or
clear a nickname. Continue opens the saved role and line. My dubs still opens
complete local drafts and their recordings. A recording stays on the device
that made it unless the learner explicitly shares an exported video.

There is one learner profile per persistent account ID. The phone sign-in
integration should resolve a verified phone number to that account ID and
expose the existing authenticated session to My practice. The current local
accounts service still uses a six-digit email code. Native apps need the
account session integration on both iOS and Android to enable My practice.

## API

| Route | Access and behavior |
| --- | --- |
| `GET /api/account` | Returns the current account or a signed-out state |
| `POST /api/account/code` and `/api/account/sign-in` | Request and verify an email code |
| `POST /api/account/sign-out` | Ends the current session |
| `GET /api/me/profile` and `PUT /api/me/profile` | Read or set a private nickname, or clear it with `{"nickname":null}` |
| `GET /api/me/saved-scenes` and `PUT /api/me/saved-scenes/:sceneId` | List the learner’s bookmarks and set them with `{"saved":true}` or `{"saved":false}` |
| `GET /api/me/progress` | Lists progress for the signed-in learner |
| `GET /api/me/progress/:sceneId` and `PUT /api/me/progress/:sceneId` | Read or save a role, line and completion for the signed-in learner |
| `GET /api/packs` | Public catalog from OSS |
| `GET /api/packs?view=manage` and pack management actions under `/api/packs` | Verified session and a publisher ID assigned by the operator |
| `/api/shares` | Optional guest sharing with the existing creator capability for publication and removal |

ESA serves the website and public API routes. The Node accounts service uses
Better Auth for email verification and sessions, with SQLite for local
development and MySQL for hosted accounts and progress. Alibaba OSS still holds
the public catalog, pack manifests, scene metadata and media. The existing owner
function is the only service that activates the pack catalog. The accounts
service invokes it through signed Alibaba Function Compute requests after it
checks publisher access. Give that service an approved cloud identity for the
existing owner function before enabling publishing. Never put Alibaba credentials
or the gateway secret in frontend configuration.

## Local development

Start a loopback SMTP inbox such as Mailpit on port 1025. Run the migration and
accounts service with the same local secret and database path.

```sh
export ACCOUNTS_AUTH_SECRET="$(openssl rand -hex 32)"
npm run accounts:migrate
npm run accounts:serve
```

In a separate terminal, proxy the local website to the accounts service.

```sh
ACCOUNTS_DEV_ORIGIN=http://127.0.0.1:8788 npm run dev -- --strictPort
```

Open `http://127.0.0.1:5173/en/account` and use an inbox in the local mail sink.
Use `ACCOUNTS_APP_ORIGIN` on the service if running Vite on a different port.
The SQLite file defaults to `.cache/parrotbook/accounts.sqlite`.

## Hosted configuration

Run the Node service with `ACCOUNTS_APP_ORIGIN=https://parrotbook.com`, a fresh
MySQL database with `utf8mb4_bin` default collation, and a verified SMTP sender.
Set `ACCOUNTS_MYSQL_URL`, `ACCOUNTS_SMTP_URL`, `ACCOUNTS_MAIL_FROM`,
`ACCOUNTS_AUTH_SECRET` and `ACCOUNTS_GATEWAY_SECRET` as private environment
variables. For a private database CA, set `ACCOUNTS_MYSQL_CA` to its PEM
certificate. Run `npm run accounts:migrate` with a migration role before starting
the service with its runtime role.

Use an HTTPS service origin in ESA's `ACCOUNTS_ORIGIN` and set the same
`ACCOUNTS_GATEWAY_SECRET` in ESA. Trust the real-client-IP header only after
verifying ESA overwrites incoming values. Set `ACCOUNTS_TRUST_ESA_CLIENT_IP=true`
then verify throttling with two distinct client IPs. Until that header is
configured, the service applies a shared throttle to incoming requests.

For the publisher, add the verified account's `usr_…` ID to
`ACCOUNTS_PUBLISHER_IDS` and the native FC host to
`ACCOUNTS_OWNER_FC_ENDPOINT`. Validate the managed origin route for pack
operations that exceed the Edge Function's initial response deadline. The
standard Function Compute deployment workflow covers the existing owner and
sharing functions. The accounts service needs its own approved deployment.
[ESA Limits](https://www.alibabacloud.com/help/en/edge-security-acceleration/esa/user-guide/what-is-functions-and-pages/)

Use `npm run test:accounts` for the server integration and
`npm run test:browser` for account and publisher UI verification.
