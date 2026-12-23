# parrotbook.com Cloudflare rollout

## Product and experience

Learners use the existing multilingual website to browse scenes, practise, and
save progress. The first publisher journey is to sign in, open the scene studio
from the account menu, add a local video, trim it and edit its dialogue, then
preview and publish the pack. Only an explicitly authorized publisher can use the
studio or call the pack management API. The existing mobile clients continue to
use the same website APIs.

This release uses username and password on `.com`. SMS and the `.cn` rollout
are separate.

## Architecture

- `parrotbook-site` serves the React build as Cloudflare Workers Static Assets.
  It uses the shared website route handling and reports the built Git revision at
  `/api/health`.
- `parrotbook-accounts` uses the dedicated `parrotbook-accounts` D1 database for
  learner accounts, sessions, progress, and saved scenes. The
  website calls it through a named service binding. The temporary ESA gateway
  requires its own secret and can be disabled by removing that secret.
- Alibaba OSS stores the catalog and media and accepts
  the studio's signed uploads. The existing Hong Kong owner function remains the
  sole catalog writer for studio publishing. The existing guest share service
  remains at `share-api.parrotbook.com`.

## First release

The `Deploy parrotbook.com` workflow runs Wrangler 4.151.1 from a GitHub
`main` checkout. The Cloudflare token needs Workers Scripts Edit and D1 Edit for
this account. Domain attachment is managed separately in the Cloudflare dashboard.

1. Configure `parrotbook-accounts` with the private Worker secret
   `ACCOUNTS_AUTH_SECRET`.
2. Configure `ACCOUNTS_OWNER_FC_ENDPOINT` and the separate Worker secrets
   `ACCOUNTS_OWNER_ACCESS_KEY_ID` and `ACCOUNTS_OWNER_ACCESS_KEY_SECRET`. The
   latter identity needs only invocation rights on `parrotbook-owner-packs`.
3. Attach `preview.parrotbook.com` as a custom domain on the site Worker
   and use `https://preview.parrotbook.com` for the GitHub variable
   `CLOUDFLARE_COM_HEALTH_ORIGIN`. Dispatch `Deploy parrotbook.com` on
   `main`. It applies D1 migrations and deploys both
   Workers before checking the built revision, account readiness, and catalog.
   Use the GitHub workflow for accounts Worker releases and keep the Worker's
   separate native Git builds disabled. With `CLOUDFLARE_COM_AUTO_DEPLOY=true`,
   qualifying merges deploy both Workers and then test live `.com` signup and
   sign-in with a temporary learner.
   The preview can read account readiness. Account sessions, sign-in and
   publication require the canonical HTTPS site.
4. While ESA serves the apex, use the private ESA accounts gateway to verify
   real sign-in and publication. Generate a separate `ACCOUNTS_GATEWAY_SECRET`
   and store it on both Workers/ESA sides of the gateway as documented in
   [accounts configuration](../accounts-and-progress.md#cloudflare-accounts-for-parrotbookcom).
   Sign in to the confirmed publisher account, then set
   `ACCOUNTS_PUBLISHER_IDS` to its exact `usr_…` ID. Repeat the publisher test
   after applying that configuration. Use an owner-approved test pack when
   validating publication against the shared catalog.
5. After verification, record the existing DNS records and attach
   `parrotbook.com` and `www.parrotbook.com` as custom domains on
   `parrotbook-site`. Keep the ESA build available until the new deployment has
   passed the canonical checks below. Set `CLOUDFLARE_COM_HEALTH_ORIGIN` to
   `https://parrotbook.com` and set `CLOUDFLARE_COM_AUTO_DEPLOY=true` for
   subsequent releases. This switches automatic website releases to Cloudflare.

If the cutover fails, remove the two Worker custom domains and restore the
recorded ESA DNS targets. Restore the GitHub health origin to the Worker preview
and turn off Cloudflare automatic deployment while diagnosing the issue. The
private ESA accounts gateway can keep using the D1 account records during rollback.

## Proof it works

| Scenario | Expected result | Check |
| --- | --- | --- |
| Preview build | Health returns the exact merged revision, accounts schema is ready, and the catalog responds | Workflow and Wrangler local smoke |
| Canonical routes | HTTPS apex responds, www redirects, localized pages load, and private routes stay out of search indexes | Browser and live response headers |
| Learner sign-in | A username and password create a session, and saved scenes and progress persist on returning sign-in | Canonical browser |
| Admin sign-in | The allowlisted account opens the studio and can request an upload. An anonymous user receives 401 and a learner receives 403 for the same API | Canonical browser and account integration tests |
| Studio publication | The video uploads to OSS. A reviewed test pack loads from the public catalog with the intended preview, dialogue, and timing | Canonical browser |
| Sharing | Existing public links still play and a new approved test share can be published and removed | Canonical browser |

For a local account schema check, run
`npx --yes wrangler@4.151.1 d1 migrations apply parrotbook-accounts --local --config accounts/wrangler.jsonc`.
Run `npm test`, `npm run build`, and Wrangler dry runs for both configuration
files before rollout.

## Open decisions

Learner accounts can run independently of the studio publisher setup. The
studio still requires the owner function invocation identity and a confirmed
publisher ID. Account readiness checks schema and configuration.
Leave the existing DNS in service until the canonical checks pass.
