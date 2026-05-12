# Amigo's PayRoll — Mobile App (Flutter)

This Flutter app is the mobile companion to the payroll web app at
https://payroll.amigo.gg. Same backend, same accounts, same data.

## What's in this build

### Employee tabs
- **Home** — today's clock-in status, latest payslip preview
- **Attendance** — selfie + GPS check-in/out, monthly calendar, leave history
- **Claims** *(new)* — submit reimbursement, track approval status
- **My Pay** — payslips and salary breakdown
- **Profile** — edit name / email / phone, change password

### Admin tabs (when logged in as owner / admin)
- **Home** — pending approvals + dashboard
- **Daily** — roll-call: mark every employee present / half / absent
- **Employees** — list + invite + detail
- **Claims** *(new)* — approve / reject / mark-paid reimbursements
- **Pay Runs** — generate and lock monthly payroll
- **Profile**

### What's new in this build (vs the previous mobile build)
1. **Reimbursements tab** — completely new, employee submit + admin review flow
2. **Late check-in popup** — when an employee checks in past the cutoff, after
   they submit a reason the app pops a card showing every admin's name + phone
   (tap to call) + email (tap to email). Matches the web behavior.
3. **Invite flow accepts email or phone** — Step 1 now has both fields,
   either one is enough, matches the web `/admin/employees/invite` flow.

### What's deferred to tomorrow
- Notification bell with badge + dropdown
- Push notifications via FCM
- Documents tab (upload / list)
- Tax declarations tab

---

## Install on an Android phone

### Easiest path — install the debug APK directly

1. On your phone, **Settings → About phone → tap "Build number" 7 times**
   to enable Developer mode (one-time).
2. Then **Settings → System → Developer options → enable "USB debugging"**.
3. Connect phone to laptop with a USB cable. Accept the "Allow USB debugging"
   prompt on the phone.
4. On the laptop, from this folder run:
   ```
   flutter install
   ```
   That pushes the build/app/outputs/flutter-apk/app-debug.apk to the phone
   and installs it.
5. Open **Amigo's PayRoll** on the phone. Sign in with the same credentials
   you use on the web.

### Or — install via APK file directly

1. The build output is at:
   ```
   D:\Users\Himanshu\Desktop\payroll\mobile\build\app\outputs\flutter-apk\app-debug.apk
   ```
2. Send that file to the phone via WhatsApp, Telegram, email, or USB transfer.
3. On the phone, open the APK. Android will say "Install blocked — unknown source".
4. Tap **Settings** in that dialog → **enable "Allow from this source"** for
   your file manager / messaging app → tap **Install**.
5. Open the app, sign in.

### For real production distribution (later)

When you want to publish to the Play Store, switch to a release build:
```
flutter build apk --release
```
The output APK at `build/app/outputs/flutter-apk/app-release.apk` is what
you'd upload to Play Console, but it needs to be signed first — your existing
`mobile/android/key.properties` (if present) handles that. Otherwise generate
a keystore once and add the path to `android/key.properties`.

---

## Test login credentials

| Role | Email | Password | Or phone OTP |
|---|---|---|---|
| Owner | `shashank@thesaladhouse.com` | `ChangeMe2026!` | (no phone yet) |
| Admin #2 | `admin@thesaladhouse.com` | `Admin@2026` | (no phone yet) |
| Admin (Divya) | (no email) | (OTP only) | `+91 9910074374` |
| Employee (Hanif) | `sakeelkhan70898@gmail.com` | `Welcome2026!` | `+91 9991453763` |
| Employee (Himanshu) | `vaishhimanshu83170@gmail.com` | `Welcome2026!` | `+91 8317041667` |

OTP delivery is via SMS through Twilio (NOTIFY_PREFERENCE=sms on the droplet).

---

## Trying the new flows

### 1. Reimbursement submit (as Hanif)
- Sign in as Hanif
- Tap **Claims** tab in the bottom nav
- Tap **+ New claim** FAB
- Category, amount, description → **Submit claim**
- Status shows "PENDING"

### 2. Reimbursement approve (as Shashank)
- Sign out, sign in as Shashank
- Tap **Claims** tab
- See Hanif's pending claim → tap **Approve** (or Reject)
- After approve, an extra **Mark as paid** button appears

### 3. Late check-in with admin contact popup (as Hanif)
- Sign in as Hanif
- Tap **Attendance** → tap **Check in**
- Take a selfie, allow location
- If you're past the cutoff (10:00 IST by default), the late-reason picker appears
- Pick a reason → submit
- After success, an amber popup appears: "Late check-in recorded. Contact your admin:"
  with Shashank's email and Divya's phone — tap to call/email directly.

### 4. Invite via email (as Shashank/admin)
- **Employees** tab → **Invite** button
- Step 1 now shows both Phone AND Email fields with "and/or" separator
- Fill just email, leave phone blank → continue
- Send → invitee gets an email with the accept link (instead of SMS)

---

## If something breaks

The backend at `https://payroll.amigo.gg` is the source of truth.
Force-quit and re-open the app to retry. If a screen shows raw JSON errors,
that's the same backend error you'd see on the web — fix it on the web side
and the mobile app picks it up immediately (no rebuild needed).

If you need to rebuild after pulling new code:
```
cd D:\Users\Himanshu\Desktop\payroll\mobile
flutter pub get
flutter build apk --debug
```
