# Parrotbook mobile releases

Both native apps use `com.parrotbook.app`. Build from a merged main revision.
Keep release credentials outside Git and build logs. Update the iOS and Android
version numbers before uploading a new store build.

## Android APK and Play bundle

Run the [Android release workflow](https://github.com/patrickchin/parrot-english/actions/workflows/android-release.yml)
on `main` with the release version and its increasing Play version code. It
builds with Node 24, JDK 21 and Android SDK 36. The artifact contains the signed
APK, signed AAB and SHA-256 checksums for that exact commit.

```sh
gh workflow run android-release.yml --ref main -f version=0.1.0 -f build_number=1
```

The GitHub `android-release` environment allows only the `main` branch. Set
its `ANDROID_KEYSTORE_BASE64` and `ANDROID_STORE_PASSWORD` secrets. Set
`ANDROID_KEY_PASSWORD` if that password differs, or the `ANDROID_KEY_ALIAS`
variable if the alias differs from `parrotbook`. Keep a secure backup of the
signing key. The release APK is for direct installation and the AAB is for the
[Play Console](https://play.google.com/console/).

Verify the APK with `apksigner verify --print-certs` and the AAB with
`jarsigner -verify`. Record the public certificate and SHA-256 of the files.
Install the release APK and practice a scene on a target device before promotion.

The APK and Play installation should share an app signing certificate so
Android can update either distribution. If the first APK ships with a locally
managed release key, bring that same app signing key when enrolling in Play App
Signing. An existing Play signing identity takes precedence. Google Play can
also provide a signed universal APK for website distribution. Follow the
[Play App Signing instructions](https://support.google.com/googleplay/android-developer/answer/9842756).

## iPhone and iPad

Use the shared **App** scheme in `ios/App/App.xcodeproj` and a supported Xcode
and iOS SDK. Select the publisher's Apple Developer team and archive for
Generic iOS Device. In Xcode Organizer, validate the signed archive and upload
to App Store Connect for TestFlight. For a local IPA export, use
`ios/ExportOptions-AppStore.plist` with `xcodebuild -exportArchive`.

Before upload, inspect the archive's bundle ID, marketing version, build
number, device platform and signing identity. The App Store icon is an
opaque 1024px PNG. Confirm the processed build and tester availability
separately in [TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/).

## Website links

ESA serves the localized `/download` route. Put the verified release APK in
the existing Hong Kong OSS bucket under `downloads/`. Use a unique filename
such as `parrotbook-0.1.0-1-<commit>.apk`, the Android package media type
`application/vnd.android.package-archive`, and attachment disposition.
Verify the anonymous download's SHA-256 before exposing the link. The APK is
a separate object from the ESA application bundle.

Set these public ESA variables only for channels that accept installs:

- `ANDROID_APK_URL` points to the versioned OSS object.
- `ANDROID_PLAY_URL` points to the Parrotbook Play listing or opt-in URL.
- `IOS_TESTFLIGHT_URL` holds the approved public TestFlight invitation link.
- `IOS_APP_STORE_URL` holds the published App Store listing link.

The download page shows availability independently for each channel. Deploy
website code through the merged main and `release/player` workflow, then
verify the links on the live site.

## Store disclosures for the publisher

Supply the publisher's approved support and public privacy policy URLs,
store audience and age ratings, and the content-rights declarations for the
selected distribution scope. Drafts and microphone takes stay on-device by
default. Creating a playback link explicitly uploads the rendered MP4 to
private OSS and issues an expiring link. Creators can revoke their links.
The current link expires in seven days and automatic OSS cleanup is disabled.
Catalog and media fetches use OSS. The owner studio can embed YouTube previews.
Use this data flow when completing Play Data safety and App Store privacy
disclosures, and confirm the live service's retention before submitting.
