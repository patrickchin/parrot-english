# Accounts and practice progress

My practice opens after sign-in. It puts the latest unfinished published scene
first, lists practice history and bookmarked scenes, and lets the learner set or
clear a nickname. Continue opens the saved role and line. My dubs still opens
complete local drafts and their recordings. A recording stays on the device
that made it unless the learner explicitly shares an exported video.

On `parrotbook.com`, learners use a username and password. Usernames are
private login identifiers and are separate from optional nicknames. Password
recovery is unavailable in this release. The Node service supports email and
mainland China phone verification for separate rollout. A verified phone
number can own one account when SMS is enabled. All methods use Better Auth
sessions.

The browser flow supports desktop and mobile browsers. The iOS and Android
wrappers both still need the account session transport. This requires a
system-browser sign-in with a verified Universal Link or Android App Link,
a short-lived single-use exchange bound to the initiating app, and session
storage in each platform's secure storage. Until that work is complete,
learners on both platforms can use My practice in their browser.

## API

| Route | Access and behavior |
| --- | --- |
| `GET /api/account` | Returns the current account or a signed-out state and advertises available sign-in methods |
| `POST /api/account/register` and `/api/account/password` | Create a username and password account and start a session, respectively, when enabled |
| `POST /api/account/code` and `/api/account/sign-in` | Request and verify a code by email or mainland phone |
| `POST /api/account/sign-out` | Ends the current session |
| `GET /api/me/profile` and `PUT /api/me/profile` | Read or set a private nickname, or clear it with `{"nickname":null}` |
| `GET /api/me/saved-scenes` and `PUT /api/me/saved-scenes/:sceneId` | List the learner’s bookmarks and set them with `{"saved":true}` or `{"saved":false}` |
| `GET /api/me/progress` | Lists progress for the signed-in learner |
| `GET /api/me/progress/:sceneId` and `PUT /api/me/progress/:sceneId` | Read or save a role, line and completion for the signed-in learner |
| `GET /api/packs` | Public catalog from OSS |
| `GET /api/packs?view=manage` and pack management actions under `/api/packs` | Verified session and a publisher ID assigned by the operator |
| `/api/shares` | Optional guest sharing with the existing creator capability for publication and removal |

ESA serves the website and public API routes. The Node accounts service uses
Better Auth for account identity and sessions and Aliyun PNVS for SMS verification, with SQLite for local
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

## Cloudflare accounts for parrotbook.com

The Cloudflare Worker configuration is `accounts/wrangler.jsonc`. It uses
the dedicated `parrotbook-accounts` D1 database created with an Asia Pacific
location hint. Apply the checked-in D1 migrations before starting the service.
The previous Parrot English database remains parked.

Build and deploy from the exact merged Git commit. Set `ACCOUNTS_AUTH_SECRET`
as a Worker secret. D1 creates the user and hashed credential in one atomic
batch. Better Auth hashes passwords, rate-limits login and registration, and
issues HTTPS session cookies.

Use Wrangler 4.151.1 for the initial rollout. A local migration smoke test
can run before deploying any code or changing public DNS.

```sh
npx --yes wrangler@4.151.1 d1 migrations apply parrotbook-accounts --local --config accounts/wrangler.jsonc
npx --yes wrangler@4.151.1 deploy --dry-run --config accounts/wrangler.jsonc
```

The Cloudflare website uses a named service binding. During the player
transition, set ESA's `ACCOUNTS_ORIGIN` to the accounts Worker's HTTPS origin
and set the same private `ACCOUNTS_GATEWAY_SECRET` on both services. Verify the
origin rejects direct requests, the website forwards cookies on HTTPS, and
anonymous clients cannot read practice data. Test registration, password login,
nickname, bookmarks, saved-line progress, sign-out, and returning sign-in.
Removing ESA's accounts origin disables the route without discarding data.

The ESA and Cloudflare deployment workflows run a Chromium smoke test against
the public `parrotbook.com` account page after deployment. The test creates a
random temporary learner, verifies automatic login and My practice, signs out,
then signs in again in a new browser context. The cleanup step runs even when
the test fails. It uses the existing Cloudflare D1 deployment token to remove
the fixture and verify that it is gone.

For admin uploads on the Cloudflare site, use the confirmed verified account's
`usr_…` ID in `ACCOUNTS_PUBLISHER_IDS` and the scoped owner function identity.
See the [Cloudflare release checks](release/cloudflare-com.md).

## Hosted Node configuration

Run the Node service with `ACCOUNTS_APP_ORIGIN=https://parrotbook.com`, a fresh
MySQL database with `utf8mb4_bin` default collation, and at least one configured
verification provider. Set `ACCOUNTS_MYSQL_URL`, `ACCOUNTS_AUTH_SECRET`, and
`ACCOUNTS_GATEWAY_SECRET` as private environment variables. Configure PNVS
for SMS as described below. To also offer email sign-in, configure the
verified SMTP sender with `ACCOUNTS_SMTP_URL` and `ACCOUNTS_MAIL_FROM`.
For a private database CA, set `ACCOUNTS_MYSQL_CA` to its PEM
certificate. Run `npm run accounts:migrate` with a migration role before starting
the service with its runtime role.

Use an HTTPS service origin in ESA's `ACCOUNTS_ORIGIN` and set the same
`ACCOUNTS_GATEWAY_SECRET` in ESA. Trust the real-client-IP header only after
verifying ESA overwrites incoming values. Set `ACCOUNTS_TRUST_ESA_CLIENT_IP=true`
then verify throttling with two distinct client IPs. Until that header is
configured, the service applies a shared throttle to incoming requests.

### PNVS staging

Set `ACCOUNTS_PNVS_SIGN_NAME` and `ACCOUNTS_PNVS_TEMPLATE_CODE` on the Node
service to enable phone sign-in. The configuration must use an eligible
provider signature and compatible template. The Aliyun console test used
`恒创联众` and `100001` and returned `VerifyResult: PASS` on December 17, 2026.
The live test through the app is pending. The workload identity needs
`dypns:SendSmsVerifyCode` and `dypns:CheckSmsVerifyCode`. Use the Alibaba
credentials chain with a dedicated runtime identity.

Set `ACCOUNTS_PNVS_DAILY_LIMIT` to the approved staging daily request cap.
The default is 50 provider send attempts per UTC day. Each number has a
60-second cooldown and a five-send daily cap. Each client IP has a ten-request
hourly send budget. The database enforces these limits across service
instances. A code lasts five minutes, allows up to five attempts, and can
issue one session. Reserve requests that time out against the send budget
because delivery can still complete. Keep the accounts secret identical
across instances.

PNVS sends only to normalized mainland China mobile numbers. The service
stores the verified number in the private account database and returns only
its last four digits to the signed-in browser. Challenge rows hold a keyed
digest and a reference. Codes stay in the handset and with PNVS except while
submitted for verification. The service returns no OTP or session token in
sign-in JSON. Verify data-at-rest protection, guardian consent, and privacy
copy before public registration. [Aliyun PNVS SMS guide](https://help.aliyun.com/zh/pnvs/user-guide/sms-authentication-service)

For the publisher, add the verified account's `usr_…` ID to
`ACCOUNTS_PUBLISHER_IDS` and the native FC host to
`ACCOUNTS_OWNER_FC_ENDPOINT`. Validate the managed origin route for pack
operations that exceed the Edge Function's initial response deadline. The
standard Function Compute deployment workflow covers the existing owner and
sharing functions. The accounts service needs its own approved deployment.
[ESA Limits](https://www.alibabacloud.com/help/en/edge-security-acceleration/esa/user-guide/what-is-functions-and-pages/)

Use `npm run test:accounts` for the server integration and
`npm run test:browser` for account and publisher UI verification.
