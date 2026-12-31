# Face scan

The standalone Parrotbook website route at `/face-scan` captures a set of still photos for an adult creator's own AI character or video workflow. The page is reachable by URL and omitted from site navigation and search indexing. It is an English-language website tool for mobile and desktop browsers.

## Capture

The browser requests the front camera after Start scan. Mirrored live preview, framing guidance, and a steady-hold ring lead through front, left and right three-quarter views, and a slight chin lift and drop. The camera turns off when paused, backgrounded, or finished. The review screen offers individual retakes and JPEG downloads, plus a ZIP containing the five original-orientation camera frames.

## Data and deployment

The independent page uses the existing ESA and Cloudflare website builds. The website serves the MediaPipe JavaScript and provides a same-origin read-only route for its pinned WASM and landmark model. Detection runs on the device in a browser worker where supported, with a main-thread fallback. The workflow is account-free and holds the photos in browser memory until the creator saves them to their device.

## Verification

Run `npm run test:browser -- tests/browser/face-scan.spec.ts` to exercise camera denial, multiple faces, the wrong direction, pausing and resuming, retakes, and ZIP/JPEG downloads. The test uses an emulated camera feed and deterministic pose measurements. Real front-camera comfort, lighting tolerance, and speed should be evaluated with the creator on a physical phone.

The production build also captured the front view from a MediaPipe test portrait provided to the real landmark worker through an emulated camera stream in phone-sized Chromium and WebKit. In those runs, the time from the hold cue to capture was about 0.6 seconds.
