# iOS build handoff — Amigo's PayRoll mobile

This Flutter codebase already runs on Android. The iOS folder doesn't exist
yet — you'll generate it as the first step on your Mac. Everything else
(API, backend, business logic, screens, i18n) is identical to Android.

---

## What you're getting

Hand the manager the entire `mobile/` folder (or this Git repo). Specifically
they need:

```
mobile/
├── lib/                  # all Dart source — screens, api, auth, i18n
├── android/              # Android project (ignore, just reference)
├── pubspec.yaml          # dependencies — what to `flutter pub get`
├── pubspec.lock          # lock file (commit this)
├── analysis_options.yaml
├── INSTALL.md
└── IOS_HANDOFF.md        # this file
```

You can zip the whole `mobile/` folder, or push to GitHub and share the
repo URL. **Exclude** `build/` and `.dart_tool/` — those are generated.

---

## Backend

No changes needed on backend. The app talks to the **already-deployed**
production API:

```
https://payroll.amigo.gg/api/v1
```

(constant lives in `lib/api.dart` — no env vars to set.)

---

## Mac prerequisites

1. **macOS 14+** (Sonoma or newer)
2. **Xcode 15+** from the App Store
3. **Flutter 3.27+** — https://docs.flutter.dev/get-started/install/macos
4. **CocoaPods** — `sudo gem install cocoapods` (Xcode usually installs it,
   but verify with `pod --version`)
5. **Apple Developer account** ($99/year) for TestFlight + App Store. For
   just running on a connected iPhone, a free Apple ID works.

Confirm everything is ready:
```bash
flutter doctor
```
All checkmarks under "iOS toolchain" should be green.

---

## Build steps (first time)

```bash
# 1. Get the code
git clone <repo-url>     # or unzip the handoff
cd mobile

# 2. Pull Dart packages
flutter pub get

# 3. Generate the iOS project (creates the `ios/` folder)
flutter create --platforms=ios --org gg.amigo .

# 4. Install iOS native deps (CocoaPods)
cd ios
pod install
cd ..

# 5. Run on a connected iPhone or simulator
flutter run                          # debug
flutter build ipa --release          # archive for distribution
```

After step 3 the `ios/Runner/Info.plist` is created. Add the **permission
descriptions** below before the first build — without them, iOS will deny
camera/location access silently.

---

## REQUIRED Info.plist additions

Edit `ios/Runner/Info.plist`. Inside `<dict>` add:

```xml
<key>NSCameraUsageDescription</key>
<string>Selfie required for attendance check-in and check-out.</string>

<key>NSPhotoLibraryUsageDescription</key>
<string>Upload your profile picture and supporting documents.</string>

<key>NSPhotoLibraryAddUsageDescription</key>
<string>Save downloaded documents or payslips to your library.</string>

<key>NSLocationWhenInUseUsageDescription</key>
<string>Tag attendance check-ins with your work location.</string>
```

These map 1:1 to the Android permissions the app already declares (camera,
photo library, fine + coarse location).

---

## REQUIRED — generate iOS app icons

Android icons are already committed (`mobile/android/.../mipmap-*`). iOS
icons need to be generated AFTER you've created the `ios/` folder via
`flutter create`. One-time step:

1. Open `mobile/pubspec.yaml`
2. Find the `flutter_launcher_icons:` section
3. Change `ios: false` → `ios: true`
4. Save the file
5. From `mobile/` run:

   ```bash
   flutter pub run flutter_launcher_icons:main
   ```

This slices `assets/icon/app_icon.png` (the master 1024×1024 indigo "A"
icon) into all 13 iOS sizes and drops them into
`ios/Runner/Assets.xcassets/AppIcon.appiconset/`. Open Xcode, the app
icon will already be set.

Commit the change once it works (`ios: true` + the generated PNGs).

---

## REQUIRED — bundle identifier + signing

In Xcode, open `ios/Runner.xcworkspace` (not `.xcodeproj`):

1. Select **Runner** in the left sidebar
2. **Signing & Capabilities** tab
3. Change **Bundle Identifier** from `com.example.payrollMobile` →
   something unique you own, e.g. `gg.amigo.payroll`
4. Pick your **Team** (your Apple Developer account)
5. **Automatically manage signing** ✓

For TestFlight / App Store you'll also want:

- App icons → drop a 1024×1024 PNG into `ios/Runner/Assets.xcassets/AppIcon.appiconset/`
  (the Android icon at `android/app/src/main/res/mipmap-*` is a good source)
- Launch screen — `ios/Runner/Base.lproj/LaunchScreen.storyboard`
- Set the version + build number in `pubspec.yaml` (line `version: 1.0.0+1`)
  — Flutter syncs both to iOS automatically.

---

## Distribution paths

### A. Quick share with a few testers
```bash
flutter build ipa --release
```
Output lands at `build/ios/ipa/payroll_mobile.ipa`. You can upload it to
**TestFlight** via Xcode → Window → Organizer → Distribute App.

### B. Run directly on Himanshu's iPhone for testing
Connect the iPhone via USB, trust the computer, then:
```bash
flutter run --release
```

### C. Publish to App Store
Same as TestFlight, then in App Store Connect promote the build to
production. Apple's review takes 1–2 days.

---

## What's in the app

Everything that runs on Android works on iOS without further code changes:

- **Auth** — email/password + phone OTP + forgot-password
- **Employee** — Dashboard, Attendance (selfie + GPS check-in/out, calendar,
  apply leave), Reimbursements (apply + view), My Pay (payslips + CTC),
  Tax, Compliance, Documents (upload/download), Notifications, Profile
  (avatar upload, language picker, change password)
- **Admin** — Daily Attendance (4-shift roll-call), Employees list +
  invite, Pay Runs (create, generate, lock), Company Settings
- **i18n** — English / Hindi / Bengali with live translation fallback;
  language switcher on the login page and in Profile

---

## Gotchas specific to iOS

1. **Camera access on simulator**: the iOS simulator has no real camera.
   For selfie check-in, you'll need a physical iPhone (or accept the
   image-picker fallback to photo library on simulator).

2. **Location on simulator**: simulator returns a fake location. To test,
   pick **Features → Location → Custom Location** in the simulator menu.

3. **HTTP App Transport Security**: production API is HTTPS so this isn't
   an issue. If you ever point at a local backend over HTTP, add an ATS
   exception to Info.plist.

4. **Build numbers must increase** for every TestFlight upload. Bump the
   build number after the `+` in `pubspec.yaml`: `1.0.0+1` → `1.0.0+2`.

5. **First `pod install` is slow** (downloads ~500 MB of CocoaPods
   dependencies). Subsequent builds are fast.

---

## Quick sanity test

After steps 1–5 above, the app should:

1. Show the login page with the language dropdown in the top-right
2. Accept `shashank@thesaladhouse.com` / `ChangeMe2026!` to log in as owner
3. Land on the dashboard with The Salad House data
4. Bottom-nav tabs: Home · Daily · Employees · Claims · Pay Runs · Profile

If any step fails: run `flutter doctor` and `flutter clean && flutter pub
get && cd ios && pod install` to reset.

---

## Files to keep an eye on

- `lib/api.dart` — base URL (line 8). Change only if pointing to a
  different backend.
- `lib/i18n.dart` — language dictionaries.
- `pubspec.yaml` — dependencies; bump `version:` for each release.
- `ios/Runner/Info.plist` — permissions and app metadata.

That's it. The whole thing is ~3,500 lines of Dart and reuses the same
production backend. Ping Himanshu if anything's unclear.
