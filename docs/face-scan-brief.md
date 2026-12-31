# Face scan

The standalone Parrotbook website route at `/face-scan` captures a set of still photos for an adult creator's own AI character or video workflow. The page is reachable by URL and omitted from site navigation and search indexing. It is an English-language website tool for mobile and desktop browsers.

## Capture

The browser requests the front camera after Start scan. A dedicated capture screen shows a mirrored preview inside an oval, one framing cue at a time, and a ring that fills as each angle is captured. Front, left and right three-quarter views lead directly to review. Users can add a slight chin lift and drop from review. The camera turns off when paused, backgrounded, or finished. The review screen offers individual retakes and JPEG downloads, plus a ZIP containing the captured original-orientation camera frames.

Desktop users can scan a QR code or copy the public scan address before starting. Either opens a fresh scan on the phone, so no photos or session data leave the original tab. The browser design references were Google’s camera mask and phone handoff, Persona’s hosted flow and three-pose sequence, iProov’s dedicated streaming state, and Veriff’s guided browser capture. [Google browser walkthrough](https://techtactician.com/google-private-id-photo-age-verification-process/), [Persona hosted flow](https://docs.withpersona.com/hosted-flow), [iProov Web SDK](https://github.com/iProov/web), [Veriff browser demo](https://www.veriff.com/live-demo).

## Data and deployment

The independent page uses the existing ESA and Cloudflare website builds. The website serves the MediaPipe JavaScript and provides a same-origin read-only route for its pinned WASM and landmark model. Detection runs on the device in a browser worker where supported, with a main-thread fallback. Capture and local downloads are account-free. Photos remain in browser memory until the creator downloads them or chooses to upload.

The review screen can upload a ZIP of the photos to the creator’s signed-in Parrotbook account. Alibaba ESA runs the live page and forwards same-origin storage requests to the Cloudflare accounts Worker. The private `parrotbook-face-references` R2 bucket holds up to one ZIP per account, with a maximum of 8 MiB per ZIP. D1 continues to hold account data. The start screen provides access to the saved ZIP and lets the creator delete it. A fresh upload asks before replacing a saved set.

## Verification

Run `npm run test:browser -- tests/browser/face-scan.spec.ts` to exercise camera denial, multiple faces, the wrong direction, pausing and resuming, the phone handoff, optional angles, retakes, and ZIP/JPEG downloads. The capture test uses an emulated camera feed and deterministic pose measurements. Real front-camera comfort, lighting tolerance, and speed should be evaluated with the creator on a physical phone.

The production edge build captured all five views using the real landmark worker with a synthetic portrait sequence in phone-sized Chromium and WebKit. Testing the actual model caught a reversed yaw and pitch convention. After correction the angle sequence completed in both engines, with about 0.7 seconds from the hold cue to capture for each view.
