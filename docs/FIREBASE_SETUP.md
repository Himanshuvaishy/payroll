# Firebase setup for shift-reminder push notifications

This is a one-time **manual** step you (Himanshu) have to do in the
Firebase Console because we can't create a Firebase project from
code. Should take ~10 minutes. After this, every future release of
the mobile app just works.

## What you'll end up with
1. A **Firebase project** named `amigo-payroll` (or whatever you pick)
2. An Android app registered with package `gg.amigo.payroll.payroll_mobile`
3. **`google-services.json`** — public-ish config the Android build reads
4. **`firebase-service-account.json`** — PRIVATE credentials the backend uses to send pushes (never commit this)

---

## Step 1 — Create the Firebase project

1. Open <https://console.firebase.google.com/>
2. Click **"Add project"**
3. Project name: `amigo-payroll` (or any name)
4. Decline Google Analytics if you don't want it (we don't use it for this)
5. Wait for project creation (~30 seconds)

## Step 2 — Register the Android app

1. On the project overview page, click the **Android icon**
2. **Android package name**: `gg.amigo.payroll.payroll_mobile` (copy this exactly — it's our app's `applicationId`)
3. **App nickname**: `Amigo's PayRoll` (optional, just a label)
4. **Debug signing certificate SHA-1**: leave blank for now (we don't use Google Sign-In or other SHA-protected services)
5. Click **Register app**

## Step 3 — Download `google-services.json`

1. Firebase shows a download button for `google-services.json`
2. Save it to your laptop
3. Send it to me (Claude) — paste the contents into the chat, or attach the file. I'll drop it into `mobile/android/app/`.
4. On the next Firebase screen, click **Next → Next → Continue to console** (skip the SDK install steps; the Flutter plugin handles those)

## Step 4 — Generate a service account key (for the backend to send pushes)

1. From the Firebase Console, click the **⚙ gear → Project settings**
2. Click the **Service accounts** tab
3. Scroll to **Firebase Admin SDK**
4. Click **Generate new private key**
5. Confirm **Generate key** — it downloads a JSON file like `amigo-payroll-firebase-adminsdk-abc123.json`
6. **This file is sensitive.** It can mint tokens to send pushes to all our users. Treat it like a password.
7. Send it to me — I'll place it on the droplet at `/opt/payroll/firebase-service-account.json` with `chmod 600` so only root can read it.

## Step 5 — I'll finish everything else

Once I have both JSONs, I'll:

1. Drop `google-services.json` into `mobile/android/app/`
2. Drop the service account JSON onto the droplet
3. Add `FCM_SERVICE_ACCOUNT_PATH=/opt/payroll/firebase-service-account.json` to `/opt/payroll/backend.env`
4. Rebuild the backend release + restart
5. Build a new APK (1.2.0+3 — bumped from 1.1.0+2 to include FCM)
6. Trigger the auto-update broadcast so every employee installs the new APK
7. Enable the `payroll-shift-reminder.timer` systemd unit so reminders start firing
8. Smoke-test by sending a manual reminder to your own phone

---

## What gets sent + when

| Shift | Start time (IST) | Reminder fires at |
|---|---|---|
| Morning kitchen | 07:00 | **06:45** |
| Tech / ops | 09:00 | **08:45** |
| Evening kitchen | 15:00 | **14:45** |

Sundays + company holidays are skipped. Anyone who has already
checked in by reminder time gets nothing.

## Cost

**Zero.** Firebase Cloud Messaging is free at any volume. Twilio
SMS costs only come into play if we add the SMS-fallback in v2 (we
don't have that today; v1 is pure push).

## Where each piece lives once it's all set up

- `mobile/android/app/google-services.json` — committed to git (public-ish, just app config)
- `/opt/payroll/firebase-service-account.json` on the droplet — NEVER committed (root-only, contains private RSA key)
- `FCM_SERVICE_ACCOUNT_PATH` env var in `/opt/payroll/backend.env`
- Backend module: `backend/lib/payroll/notifications/fcm.ex`
- Cron: `backend/lib/payroll/shift_reminder_cron.ex`
- Mobile service: `mobile/lib/services/push_notifications.dart`
- Systemd timer: `payroll-shift-reminder.timer` (every minute, enabled after Firebase setup)
