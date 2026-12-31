# Face scan

The standalone Parrotbook website route at `/face-scan` captures a set of still photos for an adult creator's own AI character or video workflow. The page is reachable by URL and omitted from site navigation and search indexing. It is an English-language website tool for mobile and desktop browsers.

## Capture

The browser requests the front camera after Start scan. Mirrored live preview, framing guidance, and a steady-hold ring lead through front, left and right three-quarter views, and a slight chin lift and drop. Users can finish after the core three views and add the chin angles from review. The camera turns off when paused, backgrounded, or finished. The review screen offers individual retakes and JPEG downloads, plus a ZIP containing the captured original-orientation camera frames.

The live layout uses a direction target next to the viewfinder, a progress ring, and one framing correction at a time. The review pass looked at the movement target in Google Pixel Face Unlock, Apple’s progress circle, iProov’s short framing prompts, and Persona’s guided left and right capture. [Google Pixel example](https://9to5google.com/2024/10/28/pixel-11-tensor-g6-face-unlock-dark/), [Apple Face ID setup](https://support.apple.com/en-us/108411), [iProov face capture screens](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/704371/449394530236909-service-definition-document-2024-05-02-1416.pdf#page=7), [Persona selfie flow](https://withpersona.com/blog/what-is-selfie-identity-verification-and-how-does-it-work).

## Data and deployment

The independent page uses the existing ESA and Cloudflare website builds. The website serves the MediaPipe JavaScript and provides a same-origin read-only route for its pinned WASM and landmark model. Detection runs on the device in a browser worker where supported, with a main-thread fallback. The workflow is account-free and holds the photos in browser memory until the creator saves them to their device.

## Verification

Run `npm run test:browser -- tests/browser/face-scan.spec.ts` to exercise camera denial, multiple faces, the wrong direction, pausing and resuming, retakes, and ZIP/JPEG downloads. The test uses an emulated camera feed and deterministic pose measurements. Real front-camera comfort, lighting tolerance, and speed should be evaluated with the creator on a physical phone.

The production edge build captured all five views using the real landmark worker with a synthetic portrait sequence in phone-sized Chromium and WebKit. Testing the actual model caught a reversed yaw and pitch convention. After correction the angle sequence completed in both engines, with about 0.7 seconds from the hold cue to capture for each view.
