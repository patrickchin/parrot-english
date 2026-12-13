# Parrotbook release board

Updated 2026-12-13, Asia/Shanghai. Codex leads implementation, specialist agents,
integration, and verification in this chat. Patrick owns participant contact and
business decisions. [Product plan](../product-plan.md) owns the broader scope.

## December 13 content and accounts update

Speeches and Poetry are live in the [Speeches & poetry category](https://parrotbook.com/en/speaking).
The release added five speeches and six poems to the existing catalog, for
23 packs and 143 scenes in total. The staged content revision was
`d38d515f7e1f755b59f8a183`. Publication went through the existing owner
function using signed Function Compute invocation. Live checks confirmed both
collections and original-audio playback controls in one scene from each.

Patrick chose one packs API with publisher permissions, learner accounts and
saved practice progress across devices. The implementation is on
`codex/accounts-progress`. The [accounts runbook](../accounts-and-progress.md)
describes local development and hosted configuration.

## Current direction

Build working software for testing with friends. Creator-permission work is
deferred for this iteration; retain factual credits and notices. Friend testing
is separate from a child release or public launch.

On 2026-11-19 Patrick reported that audio quality is fine in his latest testing;
the earlier audio-quality report is no longer an active blocker. Preserve the
working audio implementation while following the requested visual work. He
confirmed the original blue geometric bird logo and requested a matching site
identity plus simpler, right-biased player actions and less routine metadata.

The public catalogue is named **Collections** as of the owner's 2026-11-18
request. The former tag groups contain the same 21 collections / 128 scenes,
labelled **Uploaded by Patrick**. Collection cards share the scene grid and
thumbnail dimensions at phone, tablet and desktop widths; descriptions appear
on collection details. The content-package format and publication API are unchanged.
No separate tag/franchise catalogue is shown. Only the owner uploads for now,
through both an authenticated API and private browser page. The owner can hide,
show, or delete a pack independently of the player release. Delete removes its
catalogue and management entry; immutable/shared media remains stored.

Learners practice and share without an account. Support both a video file using
the device share sheet/download and an optional unlisted playback link. Hosted
sharing requires an explicit upload action, private OSS storage, seven-day link
expiry, and a removal capability kept on the creator's device. No public feed or
automatic recording upload is part of this iteration.

## Current release

The geometric-bird and player-layout increment is implemented in
[PR #305](https://github.com/patrickchin/parrot-english/pull/305), based on
`2263208b`. The exact archived PNGs are
published under immutable `branding/geometric-bird/` OSS keys; header, favicon
and Apple touch icon use those assets. No catalogue, API, recording engine,
or lifecycle policy changes are included. TypeScript, 43 app / 20 content /
1 boundary checks, 88 production Chromium/WebKit cases, 24 focused
Chromium/mobile/WebKit cases, six appearance cases and two authored-scene
recording cases pass. The authored media check
uses an ignored local cache verified against OSS ETag, after live download
latency caused a seek timeout. An independent source review found no blockers.
The extra subtitle/export checks pass 24 cases. A desktop completion jump found
by the picture-anchoring check was fixed by retaining the hidden line-picker's
footprint; phone controls remain compact. The expanded production matrix
contains 44 cases per engine. Final Firefox, geometry and native deployment
evidence is tracked on the release PR.

The icon-control increment shipped in
[PR #304](https://github.com/patrickchin/parrot-english/pull/304), merged source
`2263208b03b154177513408aea5119289c9457da`. Native ESA Git build
`189879853033600` succeeded for that exact source, confirmed by native readback
and public health. Production Chromium/WebKit checks passed 74 cases plus six
final layout cases; required Firefox QA passed 37/37. Four fresh live contexts
verified phone/desktop controls, navigation and reset cancellation, each with
one catalogue request and no runtime page errors.

The collection naming and card-sizing increment shipped in
[PR #302](https://github.com/patrickchin/parrot-english/pull/302), merged source
`89af1899bf95dc9d45d78ef8c02122f687c4cf29`. Native ESA Git build
`189785102518404` succeeded for that source and public health matched. Live
Chromium (390/1440px) and WebKit (390px) checks confirmed collection/scene card
width and thumbnail parity. Earlier local checks passed 264 browser cases with
one existing WebKit capture skip; final PR Firefox QA passed 34/34.

The 2026-11-18 loading increment shipped in
[PR #296](https://github.com/patrickchin/parrot-english/pull/296), source
`8735bf1b78262227983464687f0c207ea34d1ee0`. Native ESA Git build
`189690527187084` succeeded and public health matches that source. It preserves
the on-video subtitle and Android/replay fixes from the `2be60d01` baseline.
See [dated loading evidence](loading-performance.md) for cache, navigation,
deferred-code and thumbnail checks. The records below describe the earlier
hosted-sharing milestone.

The public player is live with **21 packs / 128 scenes**, all uploaded by Patrick.
That hosted-sharing milestone used player and API source
`8e40e5b2826892afa209e2d2409d114511938da3`, merged in
[PR #288](https://github.com/patrickchin/parrot-english/pull/288).
Player workflow
[43935531177](https://github.com/patrickchin/parrot-english/actions/runs/43935531177)
and native ESA code build `189455969566840` succeeded. Subsequent native Git
build `189456526729324` published the same source with guest sharing enabled;
independent public `/api/health` returned 200 with that exact revision.

The earlier focused browser matrix passed **48/48 engine/scenario pairs, zero skips**:
16 each in Chromium, WebKit and Firefox, across phone/tablet viewport shapes.
This includes actual synthetic recording and MP4 encoding, with an AAC fallback
when native encoding is unavailable. It does not establish physical-phone
microphone, backgrounding, audio-route or native-share reliability.

Both native APIs are deployed from the same merged `8e40e5b2` source. API workflow
[43935531075](https://github.com/patrickchin/parrot-english/actions/runs/43935531075)
passed native role, concurrency-one, source-revision and unchanged owner-auth
readbacks. The CORS fix passed 32 API tests, 22 deployment checks, package
verification and PR/main Firefox QA. Native FC now owns CORS response headers;
functions retain origin and preflight validation. Actual browser reads from
both apex and www passed with one exact Access-Control-Allow-Origin value;
foreign and malformed preflights return 403. The earlier custom-domain release
was rolled back after a browser check exposed duplicate CORS headers; plain
OPTIONS success had not detected the broken GET responses.

On 2026-11-17, the certificate contact and both domain-ownership checks passed.
Both approved free certificates are issued: owner `28562858`, sharing `28562939`.
They cover their respective API hostnames and expire **2027-02-14 07:59:59
Asia/Shanghai** (2027-02-13 23:59:59 UTC). The guest custom domain
`share-api.parrotbook.com` now routes to the existing guest function over trusted
HTTPS with TLS 1.2–1.3. Serial public checks passed: removed share 410, apex/www
preflight 204 with the exact origin, foreign preflight 403, and no-store/noindex
responses. The owner HTTPS form is prepared with native Bearer authentication;
its existing key is awaiting Mac/Bitwarden unlock before creation and hosted
CRUD acceptance. Guest-only endpoint enablement is complete: native ESA Git build
`189456526729324` published merged `8e40e5b2` with production
`SHARE_API_URL=https://share-api.parrotbook.com`. Fresh health and sharing-config
reads return 200 with the expected revision/URL; owner config remains 503 and
`OWNER_API_URL` is absent. The existing Git/build configuration is unchanged.
The real public player passed the complete sharing flow in Chromium and WebKit
at 390 × 844: MP4 download, consent, create/upload/publish, fresh-context playback,
and creator removal. Downloaded and published video hashes matched in each
engine. Both disposable shares were removed and the catalogue hash was unchanged.

Earlier provider-endpoint API and Chromium/WebKit UI checks passed private
upload, publication, fresh-browser playback and creator removal. See the
[dated hosted share evidence](hosted-share-verification.md) for the exact source,
transport and limits of each check. Patrick chose to leave automatic cleanup
disabled: seven-day link expiry and creator removal still apply; expired
private objects remain stored until removed.

## Earlier released evidence

PR [#274](https://github.com/patrickchin/parrot-english/pull/274) was explicitly
approved by Patrick, merged, and deployed through the normal Git workflow.

| Item | Observed result |
| --- | --- |
| Merged application revision | `c527d8cf5028d78e26f18617b132f835d51eb7e2` |
| GitHub deployment workflow | [43581842759](https://github.com/patrickchin/parrot-english/actions/runs/43581842759), succeeded |
| ESA build | `189032977639548`, succeeded for the same commit on `release/player` |
| Public health | Matching commit at `2026-11-14T09:44:59.072Z` |
| Live browser | Pack gallery, scoped search, scene preview playback, return to pack, and deep reload verified |
| Live content | Four packs / 128 scenes read at `2026-11-14T09:47:25.677Z`; publication was unchanged by that application release |

The initial automatic approval rejection was resolved by the owner's explicit
approval of that merge and deployment. It is no longer a release blocker.

The previous full browser run selected 597 cases: 558 passed, 24 skipped, and
15 failed. Twelve stale assertions were corrected and their focused follow-ups
passed. Three native WebKit timing interruptions remain recorded; each passed
follow-up, including a final four-case capture/stress/replay sequence. This is
not a claim of a clean full run or physical-phone reliability. The application
120 ms synchronization guard and original timing assertions were preserved.
See [engineering evidence](engineering-readiness.md).

## Active increment

Implementation PRs are merged; released recording recovery
from main `edcbc125` was integrated as `860cfcfb` before the mobile checks. Other sessions' edits in the shared checkout remain untouched.
Review steps: [content PR #275](https://github.com/patrickchin/parrot-english/pull/275)
and [implementation PR #276](https://github.com/patrickchin/parrot-english/pull/276).
New source, content, cloud setup, and publication are separate milestones.
Hosted owner CRUD acceptance remains separate from the completed API deployment.

| Work | Owner | State / next action |
| --- | --- | --- |
| Icon-forward player controls | UI + accessibility + QA | Implemented familiar media icons, short captions in all five languages, icon navigation/reset/info, and keyboard/pointer hints. Full action names include the visible captions for speech control. Status, errors, reset confirmation and sharing consent remain explicit. Production browser and rollout evidence is recorded with the implementation PR; physical-device testing remains separate. |
| Page loading and video startup | Engineering + QA + delivery | PR #296 merged and native player/API deployment succeeded at `8735bf1b`. Immutable metadata uses the browser cache; Home stays within the app; owner/share pages skip unrelated discovery; secondary code and offscreen posters load when needed. [Dated performance evidence](loading-performance.md). |
| One Packs catalogue and Patrick attribution | Delivery + content + UI | Content PR #275 merged as e8f9878b and published at 2026-11-14T17:26:27Z: 21 packs / 128 scenes, all uploaded by Patrick. All 277 JSON objects and 513 media references verified. Flat Packs UI merged in PR #276 and deployed; live 390px gallery/search/detail smoke passed. |
| Owner API + private management page | Backend + UI | Implemented and independently reviewed; local API/browser checks cover upload/retry, staging, publication, hide/show/delete. Native Bearer trigger saved/read back; missing/invalid-token rejection and apex/www preflight pass. Authenticated hosted CRUD acceptance remains. |
| Owner CLI uses the same serialized API | Content/backend | Implemented: default merge preserves unrelated packs; explicit replacement is available. The initial uploader-complete catalogue was published on 2026-11-14. Authenticated hosted CLI acceptance remains. |
| Guest file and link sharing | Backend + UI + delivery | Complete: native Git build 189456526729324 enabled the public config at 8e40e5b2 after PR #288 fixed duplicate CORS. Real public Chromium/WebKit export, download, consent, upload, fresh-context playback and removal passed without interceptions. Two test shares removed; catalogue unchanged. Automatic cleanup remains disabled. |
| Hosted API setup | Operations + delivery | Both APIs verified at 8e40e5b2 with scoped roles and concurrency one. Contact, DNS and both free certificates are complete. Guest custom HTTPS and public config are live. The owner HTTPS form awaits its saved key after Mac/Bitwarden unlock, then native auth and hosted CRUD acceptance; owner config remains disabled. [Decision](api-deployment-decision.md), [runbook](../owner-upload-deployment.md). |
| Candidate verification/review | QA + independent reviewer | Earlier source 20479f33: TypeScript, app/content/boundary/API, player/API packaging, and 316 browser passes / 16 intentional skips. Physical phones and hosted provider behavior remain separate. |
| New release and catalogue publication | Delivery | Catalogue publication complete: 21 packs / 128 scenes. Both code releases verified at 8e40e5b2. Native ESA build 189456526729324 enabled guest link sharing; owner HTTPS/CRUD acceptance and its separate endpoint enablement remain. |
| Mobile browser verification | QA + engineering | 48/48 passes, zero skips: Chromium/WebKit/Firefox each 16 cases across five shapes. Fixed clipped recovery text, missing native AAC export and notice wrapping. [Evidence and real-phone sequence](mobile-browser-verification.md). |
| Physical-device friend test | Patrick + QA | Test complete recording/replay, sharing, resume/delete, mic deny/retry, app switching, audio routes, and network on actual phones. No device row has passed yet. |
| Latest audio feedback | Patrick + QA | Patrick reports satisfactory quality in his latest testing on 2026-11-19. No active audio-quality fix is requested; retain the existing regression suite and diagnostics. |
| ESA continuation | Patrick + operations | Site plan expires **2026-11-29 00:00 Asia/Shanghai**, renewal normal / duration 0. Confirm continuation and cost before that date; no purchase or billing change authorized or made. |
| API certificate renewal | Delivery + Patrick | Both certificates expire **2027-02-14 07:59:59 Asia/Shanghai**. Automatic reissue/renewal is disabled; arrange renewal before expiry. No paid renewal or new subscription is authorized by this record. |

Architecture: ESA serves the player and private owner UI; dedicated native Node
FC APIs handle serialized pack publication and guest sharing; OSS stores media,
scene/catalog JSON, and private share state. Browser IndexedDB retains drafts
and the creator's share-removal capability. No media bytes belong in code
bundles. Owner and anonymous guest APIs have separate triggers and execution
roles. The dedicated APIs address ESA's four-fetch execution limit and ten-second
gateway response wait; they do not introduce a database or learner accounts.

Earlier [candidate verification](pack-management-verification.md): TypeScript,
39 app / 17 content / 1 boundary / 30 API tests pass. Focused browser coverage
resolves to 316 passes / 16 intentional skips after targeted reruns and the final
23 built-player / 30 visual checks. Network exhaustion cleared before the new
checks; Git pushes succeeded. No unrelated process or OS setting was changed. Earlier assessments are
historical evidence, not checks of this increment:
[product](product-readiness.md), [engineering](engineering-readiness.md),
[content](content-readiness.md).

## Device evidence

Keep contact information, recordings, private consent, and rights evidence out of
Git. Record one row per actual device/browser/output/network combination.

| Device / OS / browser / date | Source and catalogue | Mic deny/retry | Record/replay/sync | Reload/resume/delete | Native share/link/removal | Background/audio route/network | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Pending | Pending | Untested | Untested | Untested | Untested | Untested | No physical-device support claim |

## Delivery practice

Use [the management skill](skills/parrotbook-manager/SKILL.md) for bounded agent
waves, integration, independent review, and release evidence. The repository
copy is the portable source for the installed personal skill. Specialist agents
own exclusive files; the lead resolves shared decisions and keeps this board
current. No unattended worker or recurring schedule is configured.

After release, prioritize lost work, privacy-control failures, and broken
recording; then use completion, voluntary retry, return use, and direct feedback
to choose the next increment. Child use still requires its planned guardian,
storage, and content work. A broader public launch remains a separate decision.
