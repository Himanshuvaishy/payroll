# AmigoPay Mobile

Flutter mobile app that mirrors the web payroll dashboard. Talks to the
same backend at `https://payroll.amigo.gg/api/v1`.

## Stack

- Flutter 3.27 / Dart 3.6
- Routing: `go_router`
- Auth storage: `flutter_secure_storage` (KeyStore on Android, Keychain on iOS)
- HTTP: `http`

## Project layout

```
lib/
├── main.dart                  # router + app bootstrap
├── core/
│   ├── api.dart               # REST client (Bearer + X-Company-Slug)
│   ├── auth.dart              # AuthState (ChangeNotifier)
│   ├── models.dart            # User, Company, Employee, Payslip, ...
│   ├── storage.dart           # secure key/value
│   └── theme.dart             # dark theme + StatusPill + INR formatter
└── pages/
    ├── login_page.dart
    ├── register_page.dart
    ├── select_company_page.dart
    ├── app_shell.dart         # drawer + appbar + company switcher
    ├── dashboard_page.dart
    ├── my_pay_page.dart
    ├── attendance_page.dart   # check-in/out + leave
    ├── reimbursements_page.dart
    ├── tax_page.dart
    ├── documents_page.dart
    ├── admin_employees_page.dart
    ├── admin_employee_detail_page.dart
    └── admin_pay_runs_page.dart
```

## Run it

### On Chrome (fastest sanity check)
```powershell
cd D:\Users\Himanshu\Desktop\payroll\mobile
flutter run -d chrome
```

### On Android emulator
```powershell
flutter emulators --launch Pixel_7_API_34   # or whichever is set up
flutter run -d emulator-5554
```

### On a real Android phone
1. Enable Developer Options + USB debugging on the phone.
2. Plug it in via USB. Run `flutter devices` to confirm it's listed.
3. `flutter run -d <device-id>`

### Build a release APK
```powershell
flutter build apk --release
# Output: build\app\outputs\flutter-apk\app-release.apk
```

Install on phone via:
```powershell
adb install build\app\outputs\flutter-apk\app-release.apk
```

## Backend

The API base URL is hard-coded in `lib/core/api.dart`:
```dart
static const String baseUrl = 'https://payroll.amigo.gg/api/v1';
```

Swap to `http://10.0.2.2:4200/api/v1` if you want to point at a local Phoenix
backend running on your machine while testing on the Android emulator.

## What's implemented

| Feature | Status |
|---|---|
| Login + Register + Multi-company picker | ✅ |
| Auth persistence (secure storage) | ✅ |
| Dashboard (latest payslip + reminders + holidays) | ✅ |
| My Pay (list + payslip detail bottom sheet) | ✅ |
| Attendance (check in/out with state) | ✅ |
| Leave (apply via bottom-sheet form) | ✅ |
| Reimbursements (list + new claim) | ✅ |
| Tax declaration view | ✅ |
| Documents | Stub (matches web) |
| Admin: Employees list / add / remove / restore | ✅ |
| Admin: Employee detail (info + payslips + attendance) | ✅ |
| Admin: Pay Runs (create / generate / lock) | ✅ |
| Company switcher (top-right popup menu) | ✅ |
| Role-based redirects (non-admin → /dashboard) | ✅ |
