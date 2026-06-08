import 'dart:io';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
// Aliased so we can call ph.openAppSettings() from the
// permission-dialog without conflicting with image_picker's
// own openAppSettings extension.
import 'package:permission_handler/permission_handler.dart' as ph;
import 'package:table_calendar/table_calendar.dart';

import '../api.dart';
import '../auth.dart';
import '../greeting.dart';
import '../i18n.dart';
import '../theme.dart';
import 'leave_apply.dart';

class AttendanceScreen extends StatefulWidget {
  const AttendanceScreen({super.key});
  @override
  State<AttendanceScreen> createState() => _AttendanceScreenState();
}

class _AttendanceScreenState extends State<AttendanceScreen> {
  Map<String, dynamic>? _status;
  Map<String, dynamic>? _profile;
  int? _employeeId;
  bool _loading = true;
  String? _err;
  bool _busy = false;

  DateTime _focused = DateTime.now();

  // Attendance-summary section toggles. Collapsed by default so the
  // page is short — tap the section header to expand. Reduces scroll
  // for users who just want to check in/out and don't always need to
  // see the breakdown.
  bool _showMonth = false;
  bool _showLifetime = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _err = null;
    });
    try {
      final st = await Api.instance.get('/attendance/status');
      final me = await Api.instance.get('/employees/me');
      final empId = (me as Map<String, dynamic>)['data']['id'] as int;
      final m = '${_focused.year}-${_focused.month.toString().padLeft(2, '0')}';
      final prof =
          await Api.instance.get('/employees/$empId/profile?month=$m');
      setState(() {
        _status = st as Map<String, dynamic>;
        _profile = prof as Map<String, dynamic>;
        _employeeId = empId;
        _loading = false;
      });
    } on ApiException catch (e) {
      setState(() {
        _err = e.message;
        _loading = false;
      });
    }
  }

  Future<void> _check(String kind) async {
    setState(() => _busy = true);
    try {
      // 1. Location permission.
      // After Om's 2026-05-26 09:26 IST repro (POST landed with 422
      // because selfie/coords were missing and he never noticed the
      // tiny snackbar), we now surface permission failures as a
      // full-screen dialog with an "Open phone settings" button
      // instead of throwing a string into the void.
      var locPerm = await Geolocator.checkPermission();
      if (locPerm == LocationPermission.denied) {
        locPerm = await Geolocator.requestPermission();
      }
      if (locPerm == LocationPermission.denied ||
          locPerm == LocationPermission.deniedForever) {
        setState(() => _busy = false);
        if (!mounted) return;
        await _showPermissionDialog(
          title: 'Location permission needed',
          body:
              'Your check-in needs to know you are at the workplace. '
              'Tap "Open settings" below and turn ON Location for Amigo PayRoll, '
              'then try check-in again.',
          openSettingsLabel: 'Open phone settings',
          permanent: locPerm == LocationPermission.deniedForever,
        );
        return;
      }

      // Location services (GPS) off at the device level — the
      // permission can be granted but the OS toggle is off.
      final serviceOk = await Geolocator.isLocationServiceEnabled();
      if (!serviceOk) {
        setState(() => _busy = false);
        if (!mounted) return;
        await _showPermissionDialog(
          title: 'Turn on GPS',
          body:
              'Your phone\'s location service (GPS) is off. Pull down the '
              'notification shade and tap the "Location" icon to enable it, '
              'then try check-in again.',
          openSettingsLabel: 'Open phone settings',
          permanent: false,
        );
        return;
      }

      // 2. Camera permission — request it EXPLICITLY before opening
      // the camera.
      //
      // Why this is required: AndroidManifest.xml declares
      // android.permission.CAMERA. Once that permission is declared,
      // Android demands the app hold the *runtime* CAMERA grant before
      // the camera intent will hand an image back. image_picker does
      // NOT request it for us. Previously we just called pickImage()
      // and, whenever the OS quietly blocked the capture, got a null
      // and showed an "open settings" dialog — so a user who had
      // ALREADY granted camera saw that dialog AGAIN on every retry
      // (Shashank 2026-05-27 repro: "it asks again and again, won't let
      // me check in"). Nothing in the flow ever actually requested or
      // held the permission, so it never resolved.
      //
      // Requesting through permission_handler breaks the loop:
      //   granted            -> camera works, we proceed.
      //   permanently denied -> settings dialog (correct terminal step).
      //   denied this once   -> soft retry (the OS prompt showed; let
      //                         them tap Check In again and Allow).
      var camStatus = await ph.Permission.camera.status;
      if (!camStatus.isGranted) {
        camStatus = await ph.Permission.camera.request();
      }
      if (camStatus.isPermanentlyDenied || camStatus.isRestricted) {
        setState(() => _busy = false);
        if (!mounted) return;
        await _showPermissionDialog(
          title: 'Camera permission needed',
          body:
              'Check-in needs a selfie to confirm you are on-site. '
              'Camera access is currently blocked. Tap "Open settings" '
              'below, turn ON Camera for Amigo PayRoll, then try again.',
          openSettingsLabel: 'Open phone settings',
          permanent: true,
        );
        return;
      }
      if (!camStatus.isGranted) {
        // Denied this time but not permanently — the OS prompt was
        // shown and dismissed. Gentle retry, NOT the settings dialog
        // (which sent users in circles toggling a permission that was
        // never the real blocker).
        setState(() => _busy = false);
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: kRose,
            behavior: SnackBarBehavior.floating,
            margin: const EdgeInsets.all(12),
            duration: const Duration(seconds: 5),
            content: const Text(
              'Camera permission is needed for the check-in selfie. '
              'Tap Check In again and choose Allow.',
              style: TextStyle(color: Colors.white),
            ),
          ),
        );
        return;
      }

      // 3. Selfie
      final picker = ImagePicker();
      final shot = await picker.pickImage(
        source: ImageSource.camera,
        preferredCameraDevice: CameraDevice.front,
        imageQuality: 70,
        maxWidth: 1080,
      );
      if (shot == null) {
        // Camera permission is GRANTED (verified above) yet no image
        // came back — this is a genuine cancel (user backed out of the
        // camera) or the camera app hiccuped. It is NOT a permission
        // problem, so show a gentle retry instead of the scary
        // "open settings" dialog.
        setState(() => _busy = false);
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: context.pCard,
            behavior: SnackBarBehavior.floating,
            margin: const EdgeInsets.all(12),
            duration: const Duration(seconds: 5),
            content: Text(
              'Selfie not taken. Tap Check In and snap the photo to finish.',
              style: TextStyle(color: context.pText),
            ),
            action: SnackBarAction(
              label: 'Retry',
              onPressed: () => _check(kind),
            ),
          ),
        );
        return;
      }

      // 4. Location — resilient GPS fix.
      // A bare getCurrentPosition(high) + hard 20s timeout used to fail
      // outright on cheaper phones / indoors, throwing TimeoutException
      // into the catch block and looking like a failure even when every
      // permission was fine. Now: try a high-accuracy fix, and if it
      // times out fall back to the last known position so a slow GPS
      // lock doesn't block an otherwise-valid check-in.
      Position pos;
      try {
        pos = await Geolocator.getCurrentPosition(
          locationSettings:
              const LocationSettings(accuracy: LocationAccuracy.high),
        ).timeout(const Duration(seconds: 20));
      } catch (_) {
        final last = await Geolocator.getLastKnownPosition();
        if (last == null) {
          setState(() => _busy = false);
          if (!mounted) return;
          await _showPermissionDialog(
            title: 'Could not get your location',
            body:
                'Your phone could not get a GPS fix. Step near a window '
                'or go outside for a moment, make sure Location/GPS is on, '
                'then try check-in again.',
            openSettingsLabel: 'Open phone settings',
            permanent: false,
          );
          return;
        }
        pos = last;
      }

      // 4. Submit
      final fields = <String, String>{
        'latitude': pos.latitude.toString(),
        'longitude': pos.longitude.toString(),
        'accuracy': pos.accuracy.toString(),
      };

      dynamic resp;
      try {
        resp = await Api.instance.upload(
          '/attendance/check-${kind == "in" ? "in" : "out"}',
          file: File(shot.path),
          fileField: 'selfie',
          fields: fields,
        );
      } on ApiException catch (e) {
        // Three backend errors we handle in-line here:
        //   1. kitchen_must_use_kiosk → policy: kitchen team marks
        //      attendance only on the kitchen entrance phone. Show
        //      a clear dialog explaining where to tap.
        //   2. window_closed / needs_reason → ask employee for a
        //      reason, retry with late_reason included.
        //   3. already_completed_today → show a friendly "see you
        //      tomorrow" message. Don't retry — one session per day.
        if (e.code == 'kitchen_must_use_kiosk') {
          if (!mounted) return;
          setState(() => _busy = false);
          await showDialog<void>(
            context: context,
            barrierDismissible: false,
            builder: (ctx) => AlertDialog(
              backgroundColor: context.pCard,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
              ),
              titlePadding: EdgeInsets.zero,
              title: Container(
                padding: const EdgeInsets.fromLTRB(20, 18, 20, 14),
                decoration: BoxDecoration(
                  color: kIndigo.withValues(alpha: 0.12),
                  borderRadius:
                      const BorderRadius.vertical(top: Radius.circular(16)),
                  border: Border(
                      bottom: BorderSide(color: kIndigo.withValues(alpha: 0.35))),
                ),
                child: Row(children: [
                  Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: kIndigo.withValues(alpha: 0.22),
                      shape: BoxShape.circle,
                    ),
                    child: const Icon(Icons.smartphone, color: kIndigo, size: 20),
                  ),
                  const SizedBox(width: 12),
                  const Expanded(
                    child: Text(
                      'Use your restaurant phone',
                      style: TextStyle(
                          color: kIndigo,
                          fontSize: 15,
                          fontWeight: FontWeight.w700),
                    ),
                  ),
                ]),
              ),
              content: Text(
                e.message,
                style: TextStyle(color: context.pText, fontSize: 13, height: 1.4),
              ),
              actions: [
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: () => Navigator.pop(ctx),
                    child: const Text('Got it'),
                  ),
                ),
              ],
            ),
          );
          return;
        }
        if (e.code == 'already_completed_today' ||
            e.message.toLowerCase().contains('already completed')) {
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                backgroundColor: kEmerald,
                behavior: SnackBarBehavior.floating,
                margin: const EdgeInsets.all(12),
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(14)),
                content: const Text(
                  "You've already completed your work today. See you tomorrow!",
                  style: TextStyle(color: Colors.white),
                ),
              ),
            );
          }
          setState(() => _busy = false);
          await _load();
          return;
        }
        if (kind == 'out' && e.code == 'early_checkout_reason_required') {
          // Backend trips the 8-hour gate. ApiException carries the
          // structured body so we can surface "worked 6.4h of 8h" in
          // the reason dialog. The retry sends `early_checkout_reason`
          // (different field name from late_reason) so the row stamps
          // the right column + the admin SMS fires.
          if (!mounted) return;
          final body = e.body;
          final hoursWorked = (body?['hours_worked'] as num?)?.toDouble();
          final required = (body?['required_hours'] as num?)?.toInt() ?? 8;

          final reason = await _askReason(
            mode: 'early_out',
            hoursWorked: hoursWorked,
            requiredHours: required,
          );
          if (reason == null) {
            setState(() => _busy = false);
            return;
          }
          resp = await Api.instance.upload(
            '/attendance/check-out',
            file: File(shot.path),
            fileField: 'selfie',
            fields: {...fields, 'early_checkout_reason': reason},
          );
        } else if (e.code == 'window_closed' || e.code == 'needs_reason' ||
            (e.message.toLowerCase().contains('reason') ||
                e.message.toLowerCase().contains('window'))) {
          if (!mounted) return;
          final reason = await _askReason();
          if (reason == null) {
            setState(() => _busy = false);
            return;
          }
          resp = await Api.instance.upload(
            '/attendance/check-${kind == "in" ? "in" : "out"}',
            file: File(shot.path),
            fileField: 'selfie',
            fields: {...fields, 'late_reason': reason},
          );
        } else {
          rethrow;
        }
      }

      // Show the greeting to EVERY employee per Divya's 2026-05-22
      // feedback. But: a non-blocking snackbar is invisible the
      // moment a warning dialog (half-day / pending-review) opens
      // because the dialog's dimmed barrier covers it. So when a
      // dialog is going to fire, we EMBED the greeting inside it
      // instead. The happy path still gets the snackbar.
      //
      // Bug repro: Divya 2026-05-25 10:38 IST — half-day check-in.
      // Snack fired, dialog opened ~50ms later, scrim hid the snack;
      // she only saw the half-day warning and reported "no good
      // morning popup".
      if (resp is Map<String, dynamic>) {
        final admins =
            (resp['admins'] as List?)?.cast<Map<String, dynamic>>() ?? [];
        final greeting = kind == 'in'
            ? checkInGreeting(Auth.instance.me?.name)
            : checkOutGreeting(Auth.instance.me?.name);

        if (resp['auto_half_day'] == true) {
          if (mounted) await _showAutoHalfDayDialog(admins, greeting);
        } else if (resp['needs_review'] == true) {
          if (mounted) await _showPendingReviewDialog(admins, greeting);
        } else {
          // Happy path — no dialog, snack stays visible for 4s.
          if (mounted) _showGreetingSnack(kind);
        }
      }

      await _load();
    } catch (e) {
      // Friendlier failure UX after the 2026-05-26 Om repro:
      //   • If the backend rejected the request with the
      //     "enable camera and location" 422 message, treat it as
      //     a permissions problem (server got a request with no
      //     selfie or no coords) and route to the same dialog as
      //     a client-side perm denial.
      //   • Anything else still shows the snackbar, but with
      //     extra "tap to retry" affordance so the worker isn't
      //     left wondering whether they're checked in.
      final msg = e.toString();
      final permissionsLikely = msg.contains('enable camera') ||
          msg.contains('and location to check in') ||
          msg.contains('check_in_selfie_path') ||
          msg.contains('check_in_latitude') ||
          msg.contains('check_in_longitude');

      if (!mounted) return;

      if (permissionsLikely) {
        await _showPermissionDialog(
          title: 'Check-in incomplete',
          body:
              'Your phone did not share its camera selfie or your '
              'location with the server. Please allow Camera AND '
              'Location permissions for Amigo PayRoll, make sure GPS '
              'is on, and try check-in again.',
          openSettingsLabel: 'Open phone settings',
          permanent: false,
        );
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: kRose,
            behavior: SnackBarBehavior.floating,
            duration: const Duration(seconds: 6),
            margin: const EdgeInsets.all(12),
            content: Text(
              'Check-in failed: $msg',
              style: const TextStyle(color: Colors.white),
            ),
            action: SnackBarAction(
              label: 'Retry',
              textColor: Colors.white,
              onPressed: () => _check(kind),
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Full-screen dialog used by every permission-related failure
  /// path in the check-in flow. Blocking (barrierDismissible: false)
  /// because a small snackbar wasn't enough — Om missed it on
  /// 2026-05-26 and thought his check-in succeeded. Two buttons:
  ///   • "Open phone settings" — uses permission_handler to deep-link
  ///     into the OS app-settings page where the user can flip
  ///     Camera / Location toggles.
  ///   • "OK" — dismisses; the next tap on Check In starts fresh.
  Future<void> _showPermissionDialog({
    required String title,
    required String body,
    required String openSettingsLabel,
    required bool permanent,
  }) async {
    return showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) {
        return AlertDialog(
          backgroundColor: context.pCard,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
          ),
          titlePadding: EdgeInsets.zero,
          contentPadding: const EdgeInsets.fromLTRB(20, 16, 20, 12),
          title: Container(
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 14),
            decoration: BoxDecoration(
              color: kRose.withValues(alpha: 0.12),
              borderRadius:
                  const BorderRadius.vertical(top: Radius.circular(16)),
              border: Border(
                bottom: BorderSide(color: kRose.withValues(alpha: 0.4)),
              ),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: kRose.withValues(alpha: 0.25),
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(Icons.error_outline,
                      color: kRose, size: 22),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    title,
                    style: const TextStyle(
                      color: kRose,
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ],
            ),
          ),
          content: Text(
            body,
            style: TextStyle(
              fontSize: 13.5,
              height: 1.45,
              color: context.pText,
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('OK'),
            ),
            ElevatedButton.icon(
              icon: const Icon(Icons.settings, size: 16),
              label: Text(openSettingsLabel),
              onPressed: () async {
                await ph.openAppSettings();
                if (ctx.mounted) Navigator.pop(ctx);
              },
            ),
          ],
        );
      },
    );
  }

  /// Quick green snackbar with the time-of-day greeting. Replaces
  /// the previous mute "Checked in at X" message and matches the
  /// web's GreetingModal one-to-one.
  void _showGreetingSnack(String kind) {
    final name = Auth.instance.me?.name;
    final g = kind == 'in' ? checkInGreeting(name) : checkOutGreeting(name);

    ScaffoldMessenger.of(context).hideCurrentSnackBar();
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        backgroundColor: kEmerald,
        behavior: SnackBarBehavior.floating,
        margin: const EdgeInsets.all(12),
        shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14)),
        duration: const Duration(seconds: 4),
        content: Row(children: [
          Text(g.emoji, style: const TextStyle(fontSize: 24)),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(g.headline,
                      style: const TextStyle(
                          color: Colors.white,
                          fontSize: 14,
                          fontWeight: FontWeight.w700)),
                  const SizedBox(height: 2),
                  Text(g.subtitle,
                      style: const TextStyle(
                          color: Colors.white70, fontSize: 12)),
                ]),
          ),
        ]),
      ),
    );
  }

  /// Shown when the backend auto-marked today's check-in as half day
  /// (3+ hours past shift start). Distinct from the pending-review
  /// dialog in two ways:
  ///   * Visually amber → orange (more definitive, less "we're
  ///     waiting on admin")
  ///   * Copy makes it CLEAR no admin action is needed — the
  ///     decision is already made. Employee can still contact admin
  ///     to dispute, but the day is logged as half.
  Future<void> _showAutoHalfDayDialog(
      List<Map<String, dynamic>> admins, Greeting greeting) async {
    return showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) {
        return AlertDialog(
          backgroundColor: context.pCard,
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          titlePadding: EdgeInsets.zero,
          contentPadding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
          title: Container(
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 14),
            decoration: BoxDecoration(
              color: kAmber.withValues(alpha: 0.15),
              borderRadius:
                  const BorderRadius.vertical(top: Radius.circular(16)),
              border: Border(
                  bottom: BorderSide(color: kAmber.withValues(alpha: 0.45))),
            ),
            child:
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  color: kAmber.withValues(alpha: 0.3),
                  shape: BoxShape.circle,
                ),
                child:
                    const Icon(Icons.hourglass_empty, color: kAmberDark, size: 20),
              ),
              const SizedBox(width: 12),
              const Expanded(
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Today is half day',
                          style: TextStyle(
                              color: kAmberDark,
                              fontSize: 15,
                              fontWeight: FontWeight.w600)),
                      SizedBox(height: 2),
                      Text(
                          'You checked in more than 3 hours after your shift started, so today is logged as half day.',
                          style:
                              TextStyle(color: kAmberDark, fontSize: 11)),
                    ]),
              ),
            ]),
          ),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            // Greeting banner — embedded INSIDE the dialog because
            // a parallel snackbar would be hidden by the modal
            // barrier. Same emerald palette as the happy-path snack
            // so the friendly tone survives even when the day is
            // half-day.
            _GreetingBanner(greeting: greeting),
            const SizedBox(height: 12),
            Align(
              alignment: Alignment.centerLeft,
              child: Text(
                  'No admin approval needed — the day has been recorded. If you want to discuss it, contact your admin:',
                  style: TextStyle(color: context.pSubText, fontSize: 12)),
            ),
            const SizedBox(height: 10),
            ...admins.map((a) {
              final name = (a['name'] as String?) ?? '(admin)';
              final phone = a['phone'] as String?;
              return Container(
                margin: const EdgeInsets.only(bottom: 8),
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: context.pBg,
                  border: Border.all(color: context.pBorderSoft),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(name,
                          style: TextStyle(
                              color: context.pText,
                              fontSize: 13,
                              fontWeight: FontWeight.w600)),
                      const SizedBox(height: 3),
                      if (phone != null && phone.isNotEmpty)
                        Text('📞 $phone',
                            style:
                                const TextStyle(color: kIndigo, fontSize: 12))
                      else
                        Text('no phone on file',
                            style: TextStyle(color: context.pMuted, fontSize: 11)),
                    ]),
              );
            }),
          ]),
          actions: [
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Got it'),
              ),
            ),
          ],
        );
      },
    );
  }

  Future<void> _showPendingReviewDialog(
      List<Map<String, dynamic>> admins, Greeting greeting) async {
    return showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) {
        return AlertDialog(
          backgroundColor: context.pCard,
          shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(16)),
          titlePadding: EdgeInsets.zero,
          contentPadding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
          title: Container(
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 14),
            decoration: BoxDecoration(
              color: kAmber.withValues(alpha: 0.12),
              borderRadius: const BorderRadius.vertical(top: Radius.circular(16)),
              border: Border(bottom: BorderSide(color: kAmber.withValues(alpha: 0.3))),
            ),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  color: kAmber.withValues(alpha: 0.25),
                  shape: BoxShape.circle,
                ),
                child: const Icon(Icons.access_time_filled,
                    color: kAmberDark, size: 20),
              ),
              const SizedBox(width: 12),
              const Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('Late check-in recorded',
                      style: TextStyle(
                          color: kAmberDark,
                          fontSize: 15,
                          fontWeight: FontWeight.w600)),
                  SizedBox(height: 2),
                  Text(
                      'Your attendance is logged and pending admin review.',
                      style: TextStyle(color: kAmberDark, fontSize: 11)),
                ]),
              ),
            ]),
          ),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            // Greeting banner embedded in-dialog. Same reason as the
            // half-day dialog: a sibling snackbar is invisible under
            // the modal scrim.
            _GreetingBanner(greeting: greeting),
            const SizedBox(height: 12),
            Align(
              alignment: Alignment.centerLeft,
              child: Text(
                  'If you have any questions, please reach out to your admin:',
                  style: TextStyle(color: context.pSubText, fontSize: 12)),
            ),
            const SizedBox(height: 10),
            // Backend only returns admins WITH a phone now (email
            // dropped per Divya — useless for an "I'm running late"
            // ping). Render phone-only cards.
            ...admins.map((a) {
              final name = (a['name'] as String?) ?? '(admin)';
              final phone = a['phone'] as String?;
              return Container(
                margin: const EdgeInsets.only(bottom: 8),
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: context.pBg,
                  border: Border.all(color: context.pBorderSoft),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(name,
                          style: TextStyle(
                              color: context.pText,
                              fontSize: 13,
                              fontWeight: FontWeight.w600)),
                      const SizedBox(height: 3),
                      if (phone != null && phone.isNotEmpty)
                        Text('📞 $phone',
                            style: const TextStyle(
                                color: kIndigo, fontSize: 12))
                      else
                        Text('no phone on file',
                            style: TextStyle(color: context.pMuted, fontSize: 11)),
                    ]),
              );
            }),
          ]),
          actions: [
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Got it'),
              ),
            ),
          ],
        );
      },
    );
  }

  // mode = 'late_in' (default): reason for late check-in (admin reviews).
  // mode = 'early_out': mandatory reason for leaving before the 8h minimum.
  //   hoursWorked + requiredHours are surfaced in the dialog body so the
  //   employee sees exactly why they're being asked. Same chip+text UX —
  //   only the title / context paragraph / chip list / submit-label differ.
  Future<String?> _askReason({
    String mode = 'late_in',
    double? hoursWorked,
    int? requiredHours,
  }) async {
    final isEarlyOut = mode == 'early_out';
    // Listed first because the manager said this is the most common
    // late-check-in reason in the kitchen team (2026-05-26): people
    // show up on time but forget to tap check-in until 15-30 min in.
    // Admins can use this signal to differentiate "actually late" from
    // "punctual but forgot the app".
    final chips = isEarlyOut
        ? const [
            'Half-day approved by manager',
            'Family emergency',
            'Health / feeling unwell',
            'Personal errand',
            'Travel / commute issue',
            'Other',
          ]
        : const [
            'Came on time, forgot to mark attendance',
            'Traffic / vehicle issue',
            'Public transport delay',
            'Family emergency',
            'Health / unwell',
            'Other',
          ];
    // Pre-select the most common reason so Submit works on first tap
    // (Om kept losing attempts on 2026-06-03 because the dialog
    // silently did nothing when Submit was tapped without a chip
    // selected — making him think the app was broken and retry from
    // scratch). With a default, the worst case is one extra tap to
    // change the reason; the common case is one-tap Submit.
    String? selected = chips.first;
    final ctrl = TextEditingController();
    return showDialog<String>(
      context: context,
      // Disable swipe-down / tap-outside dismissal so an accidental
      // tap doesn't cancel a check-in that's already past the late
      // window. The only ways out are Submit (records reason) or
      // the explicit Cancel button.
      barrierDismissible: false,
      builder: (ctx) {
        return StatefulBuilder(builder: (ctx, set) {
          final otherEmpty =
              selected == 'Other' && ctrl.text.trim().isEmpty;
          final canSubmit = selected != null && !otherEmpty;
          final title = isEarlyOut ? 'Leaving early' : 'Late check-in';
          final intro = isEarlyOut
              ? (hoursWorked != null
                  ? "You've worked ${hoursWorked.toStringAsFixed(1)} hours today. "
                      'Tell us why you\'re leaving early — your manager will be notified.'
                  : "Tell us why you're leaving early — your manager will be notified.")
              : "You're past your shift window. Add a reason — admin will review.";
          // viewInsets.bottom = the on-screen keyboard's height (0 when
          // the keyboard is hidden). Using it as bottom padding shifts
          // the dialog content above the keyboard so the Submit button
          // + text field never get hidden when the user taps the field
          // to type. Repro: Himanshu 2026-06-08 — "testing" typed into
          // the field, keyboard popped up, Submit button disappeared
          // beneath the keyboard until the user dismissed it manually.
          final kb = MediaQuery.of(ctx).viewInsets.bottom;
          return AlertDialog(
            backgroundColor: context.pBg,
            title: Text(title, style: const TextStyle(color: kAmber)),
            // Tighter side padding + flexible vertical so the dialog
            // can grow taller / scroll instead of clipping content.
            insetPadding: EdgeInsets.fromLTRB(16, 24, 16, 24 + kb),
            contentPadding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
            content: SizedBox(
              // 380 caps the width on tablets; on phones the dialog's
              // own width constraint clamps to viewport - insetPadding.
              width: 380,
              child: SingleChildScrollView(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(intro,
                      style: TextStyle(color: context.pSubText, fontSize: 12)),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: chips.map((c) {
                      final active = c == selected;
                      return ChoiceChip(
                        label: Text(c, style: const TextStyle(fontSize: 11)),
                        selected: active,
                        onSelected: (_) => set(() => selected = c),
                      );
                    }).toList(),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: ctrl,
                    maxLines: 2,
                    // textInputAction.done + autofocus-managed so the
                    // keyboard's Done key dismisses cleanly rather than
                    // leaving the field focused after submit.
                    textInputAction: TextInputAction.done,
                    onChanged: (_) => set(() {}),
                    onEditingComplete: () => FocusScope.of(ctx).unfocus(),
                    decoration: InputDecoration(
                      hintText: selected == 'Other'
                          ? 'Tell us more (required)'
                          : 'Add a note (optional)',
                      errorText: otherEmpty
                          ? 'Required when "Other" is picked'
                          : null,
                    ),
                  ),
                  if (!canSubmit) ...[
                    const SizedBox(height: 8),
                    Text(
                      selected == null
                          ? 'Tap a reason chip to continue'
                          : 'Please add details for "Other"',
                      style: const TextStyle(
                          color: kAmber,
                          fontSize: 11,
                          fontStyle: FontStyle.italic),
                    ),
                  ],
                ]),
              ),
            ),
            actions: [
              TextButton(
                  onPressed: () => Navigator.pop(ctx, null),
                  child: Text(
                    'Cancel',
                    style: TextStyle(color: context.pSubText),
                  )),
              ElevatedButton(
                onPressed: canSubmit
                    ? () {
                        final reason = selected == 'Other'
                            ? ctrl.text.trim()
                            : '$selected${ctrl.text.trim().isEmpty ? "" : " — ${ctrl.text.trim()}"}';
                        Navigator.pop(ctx, reason);
                      }
                    : null,
                child: const Text('Submit'),
              ),
            ],
          );
        });
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_err != null && _employeeId == null) {
      return Center(child: Text(_err!, style: const TextStyle(color: kRose)));
    }

    final active = _status?['data']?['active'];
    final isOwner = Auth.instance.me?.isOwner == true;

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.all(16), children: [
        if (!isOwner) _clockCard(active),
        const SizedBox(height: 16),
        if (!isOwner && _profile != null) _attendanceSummary(),
        if (!isOwner && _profile != null) const SizedBox(height: 16),
        if (_employeeId != null) _calendar(),
        const SizedBox(height: 16),
        _leaveBtn(),
        if (!isOwner && _profile != null) const SizedBox(height: 16),
        if (!isOwner && _profile != null) _myLeavesSection(),
      ]),
    );
  }

  /// Employee's own leave history — fetched as part of /employees/:id/profile.
  /// Pending or approved-not-yet-started rows expose a Withdraw button.
  Widget _myLeavesSection() {
    final leaves = (_profile?['data']?['leaves'] as List?) ?? const [];
    if (leaves.isEmpty) return const SizedBox.shrink();

    final today = DateTime(DateTime.now().year, DateTime.now().month, DateTime.now().day);

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: context.pBg,
        border: Border.all(color: context.pBorder),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('YOUR LEAVES',
            style: TextStyle(color: context.pMuted, fontSize: 10, letterSpacing: 1.2)),
        const SizedBox(height: 10),
        ...leaves.map((raw) {
          final l = raw as Map<String, dynamic>;
          final id = l['id'] as int;
          final status = (l['status'] as String?) ?? 'pending';
          final sd = l['start_date'] as String?;
          final ed = l['end_date'] as String?;
          final days = l['days']?.toString() ?? '0';
          final reason = l['reason'] as String?;
          final typeName = (l['leave_type'] as Map?)?['name'] as String?;

          // Backend computes can_withdraw with the full rule
          // (status + date + same-day shift-start cutoff). Mobile
          // just reads the flag, keeps everything in lock-step
          // with the web client + backend enforcement.
          final canWithdraw = l['can_withdraw'] == true;

          return Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: context.pCard,
                border: Border.all(color: context.pBorderSoft),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(
                    child: Text(
                      '${sd ?? '?'} → ${ed ?? '?'} · $days day(s)',
                      style: TextStyle(color: context.pText, fontWeight: FontWeight.w600, fontSize: 13),
                    ),
                  ),
                  _statusPill(status),
                ]),
                if (typeName != null) ...[
                  const SizedBox(height: 4),
                  Text(typeName, style: TextStyle(color: context.pSubText, fontSize: 12)),
                ],
                if (reason != null && reason.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(reason, style: TextStyle(color: context.pSubText, fontSize: 11)),
                ],
                if (canWithdraw) ...[
                  const SizedBox(height: 8),
                  Align(
                    alignment: Alignment.centerRight,
                    child: OutlinedButton(
                      onPressed: _busy ? null : () => _withdrawLeave(id, days, typeName ?? ''),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: kRoseDark,
                        side: const BorderSide(color: kRose),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                      ),
                      child: const Text('Withdraw'),
                    ),
                  ),
                ],
              ]),
            ),
          );
        }),
      ]),
    );
  }

  Future<void> _withdrawLeave(int id, String days, String typeName) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Withdraw leave?'),
        content: Text('Cancel this $days-day $typeName request?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep')),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(backgroundColor: kRose),
            child: const Text('Withdraw'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    setState(() => _busy = true);
    try {
      await Api.instance.post('/leave/requests/$id/cancel', body: const {});
      if (mounted) await _load();
    } on ApiException catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.message), backgroundColor: kRose),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _statusPill(String status) {
    final color = switch (status) {
      'approved' => kEmerald,
      'rejected' => kRose,
      'cancelled' => context.pMuted,
      _ => kAmber,
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(99),
      ),
      child: Text(
        status.toUpperCase(),
        style: TextStyle(color: color, fontSize: 9, fontWeight: FontWeight.w600, letterSpacing: 0.8),
      ),
    );
  }

  /// Cleaner attendance summary — replaces the cramped 2-column tile grid
  /// with a row-list design. Each line: colored dot + simple English label
  /// on the left, big number on the right. Tap a row for an explanation
  /// in plain language. Two sections: "This month" and "Since you joined".
  Widget _attendanceSummary() {
    final t = I18n.of(context);
    final lifetime = _profile?['data']?['lifetime'] as Map? ?? {};
    final stats = _profile?['data']?['stats'] as Map? ?? {};

    final doj = lifetime['date_of_joining']?.toString() ?? '—';

    // stats.present is now the *trusted* present count: working
    // days in the month so far minus filed leaves minus admin-marked
    // absences. Gap days count as worked. Show "X / Y" so the
    // employee sees the math, matching the web's same tile.
    final presentVal = stats['present'] ?? 0;
    final monthWorking = stats['working_days'];
    final monthPresentDisplay = monthWorking == null
        ? '$presentVal'
        : '$presentVal / $monthWorking';

    final monthItems = <_SummaryItem>[
      _SummaryItem(
        label: t.tr('Present'),
        value: monthPresentDisplay,
        unit: t.tr('days'),
        tone: kEmerald,
        icon: Icons.check_circle,
        info: t.tr(
            'Working days this month — we count you present unless you filed a leave or admin marked you absent.'),
      ),
      _SummaryItem(
        label: t.tr('Half day'),
        value: '${stats['half_day'] ?? 0}',
        unit: t.tr('days'),
        tone: kAmber,
        icon: Icons.timelapse,
        info: t.tr(
            'Days that count as half — you left early or came too late.'),
      ),
      _SummaryItem(
        label: t.tr('Absent'),
        value: '${stats['absent'] ?? 0}',
        unit: t.tr('days'),
        tone: kRose,
        icon: Icons.cancel,
        info: t.tr(
            'Days the manager marked you absent — no check-in and no leave.'),
      ),
      _SummaryItem(
        label: t.tr('Waiting for manager'),
        value: '${stats['pending_review'] ?? 0}',
        unit: t.tr('days'),
        tone: kAmber,
        icon: Icons.hourglass_bottom,
        info: t.tr(
            'Late check-ins this month the manager has not decided on yet.'),
      ),
      _SummaryItem(
        label: t.tr('Days off'),
        value: '${_decToInt(stats['leave_days'])}',
        unit: t.tr('days'),
        tone: kIndigo,
        icon: Icons.beach_access,
        info: t.tr(
            'Leave days you asked for this month — both approved and waiting.'),
      ),
    ];

    final lifetimeItems = <_SummaryItem>[
      _SummaryItem(
        label: t.tr('Days present'),
        value: '${lifetime['total_days_worked'] ?? 0}',
        unit: t.tr('days'),
        tone: kEmerald,
        icon: Icons.check_circle,
        // total_days_worked is now the trusted count: working days
        // since joining minus filed leaves minus admin-marked
        // absences. Days without a check-in still count as worked
        // unless a leave was filed — the app is recent and forgetting
        // to clock in shouldn't drag this number down.
        info: t.tr(
            'Every working day since you joined, minus the leaves you took.'),
      ),
      _SummaryItem(
        label: t.tr('Days off taken'),
        value: '${_decToInt(lifetime['total_leaves_taken'])}',
        unit: t.tr('days'),
        tone: kIndigo,
        icon: Icons.beach_access,
        info: t.tr(
            'All approved days off you have taken since you joined.'),
      ),
      _SummaryItem(
        label: t.tr('Half days'),
        value: '${lifetime['total_half_days'] ?? 0}',
        unit: t.tr('days'),
        tone: kAmber,
        icon: Icons.timelapse,
        info: t.tr('Every half day since you joined.'),
      ),
      _SummaryItem(
        label: t.tr('Days late'),
        value: '${lifetime['total_late_days'] ?? 0}',
        unit: t.tr('days'),
        tone: (lifetime['total_late_days'] ?? 0) > 0 ? kRose : context.pMuted,
        icon: Icons.access_time,
        info: t.tr(
            'Every day you came after your shift cutoff time since you joined.'),
      ),
    ];

    return Container(
      decoration: BoxDecoration(
        color: context.pCard,
        border: Border.all(color: context.pBorder),
        borderRadius: BorderRadius.circular(16),
        boxShadow: [
          BoxShadow(
            color: kIndigo.withValues(alpha: 0.04),
            blurRadius: 12,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Header band — indigo tint, title + joined date.
          Container(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
            decoration: BoxDecoration(
              gradient: LinearGradient(
                colors: [
                  kIndigo.withValues(alpha: 0.10),
                  kIndigo.withValues(alpha: 0.02),
                ],
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
              ),
              borderRadius: const BorderRadius.vertical(
                  top: Radius.circular(16)),
              border: Border(
                  bottom: BorderSide(color: kIndigo.withValues(alpha: 0.15))),
            ),
            child: Row(
              children: [
                Container(
                  width: 32,
                  height: 32,
                  decoration: BoxDecoration(
                    color: kIndigo.withValues(alpha: 0.15),
                    shape: BoxShape.circle,
                  ),
                  child: Icon(Icons.calendar_month, color: kIndigo, size: 18),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        t.tr('Your attendance'),
                        style: TextStyle(
                          color: context.pText,
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text('${t.tr('You joined on')} $doj',
                          style: TextStyle(
                              fontSize: 11, color: context.pSubText)),
                    ],
                  ),
                ),
              ],
            ),
          ),

          // Collapsible "This month" section — tap header to expand.
          _collapsibleSection(
            label: t.tr('This month'),
            dotColor: kIndigo,
            labelColor: kIndigo,
            expanded: _showMonth,
            onToggle: () => setState(() => _showMonth = !_showMonth),
            child: _summaryGrid(monthItems),
          ),

          // Collapsible "Since you joined" section.
          _collapsibleSection(
            label: t.tr('Since you joined'),
            dotColor: context.pMuted,
            labelColor: context.pSubText,
            expanded: _showLifetime,
            onToggle: () => setState(() => _showLifetime = !_showLifetime),
            child: _summaryGrid(lifetimeItems),
          ),
          const SizedBox(height: 8),
        ],
      ),
    );
  }

  /// A section header that's tappable to expand/collapse its content.
  /// The grid stays hidden by default so the attendance page is short
  /// — users only see the tiles when they want them. Chevron rotates
  /// to indicate state.
  Widget _collapsibleSection({
    required String label,
    required Color dotColor,
    required Color labelColor,
    required bool expanded,
    required VoidCallback onToggle,
    required Widget child,
  }) {
    return Column(
      children: [
        InkWell(
          onTap: onToggle,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
            child: Row(children: [
              Container(
                width: 6,
                height: 6,
                decoration: BoxDecoration(
                  color: dotColor,
                  shape: BoxShape.circle,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  label.toUpperCase(),
                  style: TextStyle(
                    fontSize: 11,
                    color: labelColor,
                    letterSpacing: 1.0,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              AnimatedRotation(
                duration: const Duration(milliseconds: 180),
                turns: expanded ? 0.5 : 0,
                child: Icon(Icons.keyboard_arrow_down,
                    size: 18, color: labelColor),
              ),
            ]),
          ),
        ),
        AnimatedCrossFade(
          firstChild: const SizedBox(width: double.infinity, height: 0),
          secondChild: Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
            child: child,
          ),
          crossFadeState: expanded
              ? CrossFadeState.showSecond
              : CrossFadeState.showFirst,
          duration: const Duration(milliseconds: 220),
        ),
      ],
    );
  }

  /// Compact 2-column grid of tappable tiles — replaces the previous
  /// tall row-list. Each tile shows: icon circle (top-left) + value +
  /// unit + label. Tap → bottom-sheet with the explanation.
  Widget _summaryGrid(List<_SummaryItem> items) {
    return GridView.count(
      crossAxisCount: 2,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      crossAxisSpacing: 8,
      mainAxisSpacing: 8,
      // Width / height ratio. Tweak this to control tile height — 1.65
      // gives roughly 110px tall on a 360-dp phone, fitting icon +
      // number + label without feeling cramped.
      childAspectRatio: 1.65,
      children: items.map(_summaryTile).toList(),
    );
  }

  Widget _summaryTile(_SummaryItem it) {
    return InkWell(
      onTap: () => _showInfo(it.label, it.info),
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.fromLTRB(12, 10, 10, 10),
        decoration: BoxDecoration(
          color: it.tone.withValues(alpha: 0.06),
          border: Border.all(color: it.tone.withValues(alpha: 0.25)),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            // Top row: icon circle + tiny ⓘ in the opposite corner.
            Row(
              children: [
                Container(
                  width: 30,
                  height: 30,
                  decoration: BoxDecoration(
                    color: it.tone.withValues(alpha: 0.18),
                    shape: BoxShape.circle,
                  ),
                  child: Icon(it.icon, color: it.tone, size: 16),
                ),
                const Spacer(),
                Container(
                  width: 16,
                  height: 16,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(
                        color: it.tone.withValues(alpha: 0.4), width: 1),
                  ),
                  child: Center(
                    child: Text(
                      'i',
                      style: TextStyle(
                        color: it.tone.withValues(alpha: 0.8),
                        fontSize: 9,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
              ],
            ),
            // Bottom row: big number + unit on one baseline, label
            // underneath. Keeps the visual hierarchy "number first".
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.baseline,
                  textBaseline: TextBaseline.alphabetic,
                  children: [
                    Text(
                      it.value,
                      style: TextStyle(
                        color: it.tone,
                        fontSize: 26,
                        fontWeight: FontWeight.w700,
                        height: 1,
                      ),
                    ),
                    const SizedBox(width: 4),
                    Text(
                      it.unit,
                      style: TextStyle(
                        color: it.tone.withValues(alpha: 0.7),
                        fontSize: 11,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 2),
                Text(
                  it.label,
                  style: TextStyle(
                    color: context.pText,
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  void _showInfo(String label, String info) {
    showModalBottomSheet(
      context: context,
      builder: (ctx) => Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  width: 24,
                  height: 24,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(color: kIndigo),
                  ),
                  child: const Center(
                    child: Text('i',
                        style: TextStyle(
                            color: kIndigo,
                            fontSize: 13,
                            fontWeight: FontWeight.w700)),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(label,
                      style: const TextStyle(
                          fontWeight: FontWeight.w700, fontSize: 16)),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Text(info, style: const TextStyle(fontSize: 13)),
            const SizedBox(height: 16),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: () => Navigator.of(ctx).pop(),
                child: const Text('OK'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Returns the status text + check-in/out buttons for the Today
  /// card. Three states:
  ///   1. completed today → green "✓ You've completed" + NO buttons
  ///   2. currently in   → "Checked in at X" + [Check out] enabled
  ///   3. never in       → "You haven't checked in yet" + [Check in]
  ///
  /// Backend rejects a second check-in on the same operational day
  /// with `already_completed_today`, so hiding the button here is
  /// just the UI mirror of that rule.
  List<Widget> _buildClockBody(dynamic active, bool isOff) {
    // Detect "day already complete today" — active is null (no open
    // log) AND today's recent log has check_out_at set.
    final recent = (_status?['data']?['recent'] as List?) ?? const [];
    final todayIso =
        '${DateTime.now().year.toString().padLeft(4, '0')}-'
        '${DateTime.now().month.toString().padLeft(2, '0')}-'
        '${DateTime.now().day.toString().padLeft(2, '0')}';
    Map<String, dynamic>? completedToday;
    if (active == null) {
      for (final l in recent) {
        final m = l as Map<String, dynamic>;
        if (m['work_date'] == todayIso && m['check_out_at'] != null) {
          completedToday = m;
          break;
        }
      }
    }

    String fmtHM(String iso) {
      final t = DateTime.parse(iso).toLocal();
      final h12 = t.hour == 0
          ? 12
          : t.hour > 12
              ? t.hour - 12
              : t.hour;
      final mm = t.minute.toString().padLeft(2, '0');
      final ap = t.hour >= 12 ? 'PM' : 'AM';
      return '$h12:$mm $ap';
    }

    final isCurrentlyIn =
        active != null && active['check_out_at'] == null;

    // Status text widget for each state.
    final Widget status;
    if (isCurrentlyIn) {
      status = Text(
        'Checked in at ${fmtHM(active['check_in_at'])}. Remember to check out at end of day.',
        style: TextStyle(color: context.pText, fontSize: 14),
      );
    } else if (completedToday != null) {
      status = Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: const [
              Text('✓ ', style: TextStyle(color: kEmerald, fontSize: 14)),
              Expanded(
                child: Text("You've completed your work today",
                    style: TextStyle(
                        color: kEmerald,
                        fontSize: 14,
                        fontWeight: FontWeight.w600)),
              ),
            ]),
            const SizedBox(height: 2),
            Text(
              'In ${fmtHM(completedToday['check_in_at'])} · Out ${fmtHM(completedToday['check_out_at'])}',
              style: TextStyle(color: context.pSubText, fontSize: 12),
            ),
            const SizedBox(height: 4),
            Text(
              'See you tomorrow!',
              style: TextStyle(color: context.pSubText, fontSize: 12),
            ),
          ]);
    } else {
      status = Text(
        "You haven't checked in yet.",
        style: TextStyle(color: context.pText, fontSize: 14),
      );
    }

    // Hide BOTH buttons when the day is already complete — backend
    // would reject a second check-in anyway and the employee
    // shouldn't be tempted to try.
    if (completedToday != null) {
      return [status];
    }

    return [
      status,
      const SizedBox(height: 14),
      Row(children: [
        Expanded(
          child: ElevatedButton.icon(
            icon: const Icon(Icons.login),
            label: Text(_busy ? 'Please wait…' : 'Check in'),
            onPressed:
                _busy || isOff || isCurrentlyIn ? null : () => _check('in'),
            style: ElevatedButton.styleFrom(backgroundColor: kEmerald),
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: ElevatedButton.icon(
            icon: const Icon(Icons.logout),
            label: const Text('Check out'),
            onPressed:
                _busy || isOff || !isCurrentlyIn ? null : () => _check('out'),
            style: ElevatedButton.styleFrom(backgroundColor: kRose),
          ),
        ),
      ]),
    ];
  }

  Widget _clockCard(dynamic active) {
    // off_today is set by the backend on Sundays + company holidays.
    // When present, check-in/check-out are disabled and a banner
    // replaces the normal "you haven't checked in" message.
    final off = _status?['data']?['off_today'] as Map<String, dynamic>?;
    final isOff = off != null;

    // today_shift carries the EFFECTIVE shift for today plus a flag
    // for whether admin overrode it. When overridden, we render a
    // small "Moved to evening today" banner so the staff knows the
    // change happened and shows up at the right hour.
    final todayShift =
        _status?['data']?['today_shift'] as Map<String, dynamic>?;
    final shiftOverridden = (todayShift?['overridden_today'] as bool?) ?? false;
    final shiftLabel = (todayShift?['shift'] as String?) ?? '';
    final defaultShift = (todayShift?['default_shift'] as String?) ?? '';

    // must_use_kiosk: kitchen team marks attendance only on the shared
    // restaurant phone. SHORT-CIRCUIT the whole card — no Check-in /
    // Check-out buttons, no camera prompt, no GPS request. Just a
    // clear banner pointing them to the shared phone. Backend exposes
    // the message string so admins can edit copy without a redeploy.
    final mustUseKiosk =
        (_status?['data']?['must_use_kiosk'] as bool?) ?? false;
    final kioskMessage =
        (_status?['data']?['must_use_kiosk_message'] as String?) ??
            'Please mark your attendance on the shared restaurant phone — tap your name there.';

    if (mustUseKiosk) {
      return Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: kIndigo.withValues(alpha: 0.10),
          border: Border.all(color: kIndigo.withValues(alpha: 0.45)),
          borderRadius: BorderRadius.circular(14),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('TODAY',
              style: TextStyle(
                  color: context.pMuted, fontSize: 10, letterSpacing: 1.2)),
          const SizedBox(height: 10),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                color: kIndigo.withValues(alpha: 0.20),
                shape: BoxShape.circle,
              ),
              child: const Icon(Icons.smartphone, color: kIndigo, size: 22),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Use the shared restaurant phone',
                      style: TextStyle(
                          color: kIndigo,
                          fontSize: 15,
                          fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      kioskMessage,
                      style: TextStyle(
                          color: context.pText, fontSize: 13, height: 1.4),
                    ),
                    if (shiftOverridden) ...[
                      const SizedBox(height: 8),
                      Text(
                        '🔁 Today only: moved to $shiftLabel shift'
                        '${defaultShift.isNotEmpty ? " (default $defaultShift)" : ""}.',
                        style: const TextStyle(
                            color: kIndigo,
                            fontSize: 12,
                            fontWeight: FontWeight.w500),
                      ),
                    ],
                  ]),
            ),
          ]),
        ]),
      );
    }

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: isOff ? kAmber.withValues(alpha: 0.10) : context.pBg,
        border: Border.all(color: isOff ? kAmber : context.pBorder),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('TODAY',
            style:
                TextStyle(color: context.pMuted, fontSize: 10, letterSpacing: 1.2)),
        const SizedBox(height: 8),
        if (shiftOverridden && !isOff) ...[
          Container(
            padding: const EdgeInsets.all(10),
            margin: const EdgeInsets.only(bottom: 8),
            decoration: BoxDecoration(
              color: kIndigo.withValues(alpha: 0.08),
              border: Border.all(color: kIndigo.withValues(alpha: 0.3)),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Row(children: [
              const Text('🔁 ', style: TextStyle(fontSize: 16)),
              Expanded(
                child: Text(
                  'Today only: moved to $shiftLabel shift'
                  '${defaultShift.isNotEmpty ? " (default $defaultShift)" : ""}.',
                  style: const TextStyle(
                      color: kIndigo, fontSize: 12, fontWeight: FontWeight.w500),
                ),
              ),
            ]),
          ),
        ],
        if (isOff) ...[
          Row(children: [
            const Text('🌴 ', style: TextStyle(fontSize: 18)),
            Expanded(
              child: Text(
                (off['message'] as String?) ?? 'Today is a non-working day.',
                style: const TextStyle(color: kAmberDark, fontSize: 14, fontWeight: FontWeight.w500),
              ),
            ),
          ]),
          const SizedBox(height: 4),
          Text(
            'No check-in needed today.',
            style: TextStyle(color: context.pSubText, fontSize: 12),
          ),
        ] else
          ..._buildClockBody(active, isOff),
      ]),
    );
  }

  Widget _calendar() {
    final logs = (_profile?['data']?['attendance'] as List?) ?? const [];
    final leaves = (_profile?['data']?['leaves'] as List?) ?? const [];
    final stats = _profile?['data']?['stats'] as Map? ?? {};

    final logsByDate = <String, dynamic>{};
    for (final l in logs) {
      logsByDate[(l as Map)['work_date'].toString()] = l;
    }

    DateTime startOf(DateTime d) => DateTime(d.year, d.month, d.day);
    bool inRange(DateTime d, dynamic leave) {
      final s = DateTime.parse((leave as Map)['start_date'].toString());
      final e = DateTime.parse(leave['end_date'].toString());
      final dd = startOf(d);
      return !dd.isBefore(startOf(s)) && !dd.isAfter(startOf(e));
    }

    return Container(
      padding: const EdgeInsets.all(8),
      decoration: BoxDecoration(
        color: context.pBg,
        border: Border.all(color: context.pBorder),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(8, 8, 8, 0),
          child: Row(children: [
            Text('Your calendar', style: TextStyle(color: context.pText, fontWeight: FontWeight.w600)),
            const Spacer(),
            _miniStat('Present', stats['present'] ?? 0, kEmerald),
            const SizedBox(width: 6),
            _miniStat('Absent', stats['absent'] ?? 0, kRose),
            const SizedBox(width: 6),
            _miniStat('Off', _decToInt(stats['leave_days']), kViolet),
          ]),
        ),
        TableCalendar(
          firstDay: DateTime(2024, 1, 1),
          lastDay: DateTime.now().add(const Duration(days: 365)),
          focusedDay: _focused,
          onPageChanged: (d) {
            _focused = d;
            _load();
          },
          headerStyle: HeaderStyle(
            formatButtonVisible: false,
            titleCentered: true,
            titleTextStyle: TextStyle(color: context.pText, fontWeight: FontWeight.w600),
            leftChevronIcon: Icon(Icons.chevron_left, color: context.pSubText),
            rightChevronIcon: Icon(Icons.chevron_right, color: context.pSubText),
          ),
          daysOfWeekStyle: DaysOfWeekStyle(
            weekdayStyle: TextStyle(color: context.pMuted, fontSize: 11),
            weekendStyle: TextStyle(color: context.pMuted, fontSize: 11),
          ),
          calendarBuilders: CalendarBuilders(
            defaultBuilder: (ctx, day, _) {
              return _cell(day, logsByDate, leaves, inRange, isToday: false);
            },
            outsideBuilder: (ctx, day, _) {
              // Adjacent-month days: just a faded number, no chip.
              return calendarChip(day.day, context.pMuted, faded: true);
            },
            todayBuilder: (ctx, day, _) {
              // No outer wrapper — pass isToday so the ring renders
              // INSIDE the chip and the cell stays the same size as
              // its neighbours. Earlier we wrapped today in a
              // bordered Container with margin: 2 + border: 1.5,
              // which shrunk today by ~7px and visually misaligned
              // it against the rest of the row.
              return _cell(day, logsByDate, leaves, inRange, isToday: true);
            },
          ),
        ),
        const SizedBox(height: 8),
        const CalendarLegend(),
      ]),
    );
  }

  Widget _cell(DateTime day, Map<String, dynamic> logsByDate, List<dynamic> leaves,
      bool Function(DateTime, dynamic) inRange,
      {required bool isToday}) {
    final dateKey = DateFormat('yyyy-MM-dd').format(day);
    final log = logsByDate[dateKey];
    final onLeave = leaves.firstWhere(
      (l) =>
          ((l as Map)['status'] == 'approved' || l['status'] == 'pending') &&
          inRange(day, l),
      orElse: () => null,
    );

    // Pull joining date so pre-hire days stay neutral (and so we
    // don't claim someone was "present" before they were employed).
    final lifetime = _profile?['data']?['lifetime'] as Map? ?? {};
    final joiningStr = lifetime['date_of_joining']?.toString();
    final joining = joiningStr == null || joiningStr.isEmpty
        ? null
        : DateTime.tryParse(joiningStr);

    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final cellDay = DateTime(day.year, day.month, day.day);
    final isFuture = cellDay.isAfter(today);
    final isBeforeJoin = joining != null &&
        cellDay.isBefore(DateTime(joining.year, joining.month, joining.day));
    // Weekly off (default Sunday, configurable per company via
    // company.weekly_off_days exposed in /me). Falls back to Sunday
    // when Auth.me is null (early bootstrap or signed-out states).
    final weeklyOff = Auth.instance.me?.weeklyOffDays ?? const [7];
    final isSunday = weeklyOff.contains(day.weekday);

    Color color = context.pSubText;
    bool faded = false;

    if (isBeforeJoin) {
      color = context.pMuted;
      faded = true;
    } else if (onLeave != null) {
      // Distinguish approved leave (planned, kViolet — matches the
      // "Off" mini-stat badge) from pending leave (waiting on admin,
      // kAmber). Before this fix, BOTH painted red which made staff
      // think their leave was auto-rejected before admin had even
      // looked at it. Now pending leaves clearly read as "waiting".
      final leaveStatus = (onLeave as Map)['status'] as String?;
      if (leaveStatus == 'pending') {
        color = kAmber;
      } else {
        color = kViolet;
      }
    } else if (log != null) {
      switch (log['review_status']) {
        case 'approved':
          color = kEmerald;
          break;
        case 'half_day':
          color = kAmber;
          break;
        case 'absent':
          color = kRose;
          break;
        case 'pending':
          color = kAmber;
          break;
      }
    } else if (isSunday) {
      color = context.pMuted;
      faded = true;
    } else if (isFuture) {
      color = context.pMuted;
      faded = true;
    } else {
      // Default-to-worked: past weekday (or today) after joining,
      // no leave on file, no admin-marked absent. Trust that the
      // employee was at work — matches the "Days you worked" tile.
      color = kEmerald;
    }

    return calendarChip(day.day, color, faded: faded, isToday: isToday);
  }

  Widget _miniStat(String label, dynamic value, Color tone) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.15),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text('$value $label',
          style: TextStyle(color: tone, fontSize: 10, fontWeight: FontWeight.w600)),
    );
  }

  int _decToInt(dynamic d) {
    if (d == null) return 0;
    return num.tryParse(d.toString())?.toInt() ?? 0;
  }

  Widget _leaveBtn() {
    // Light amber/orange filled button so it stands out from the
    // emerald Check in / rose Check out clock card. Says "Apply for
    // leave" — matches the wording on the web admin side.
    return SizedBox(
      width: double.infinity,
      child: ElevatedButton.icon(
        icon: const Icon(Icons.event_note),
        label: const Text('Apply for leave'),
        onPressed: () async {
          final ok = await Navigator.push<bool>(context,
              MaterialPageRoute(builder: (_) => const LeaveApplyScreen()));
          if (ok == true) _load();
        },
        style: ElevatedButton.styleFrom(
          padding: const EdgeInsets.symmetric(vertical: 14),
          backgroundColor: const Color(0xFFFFD18C), // light orange
          foregroundColor: const Color(0xFF8B4A00), // dark amber text for contrast
          elevation: 0,
        ),
      ),
    );
  }
}

/// Internal value-object describing one of the 9 summary rows on the
/// employee attendance page. `icon` shows in a colored circle on the
/// left, `value` + `unit` on the right, `info` is the plain-English
/// explanation shown when the row is tapped.
class _SummaryItem {
  const _SummaryItem({
    required this.label,
    required this.value,
    required this.unit,
    required this.tone,
    required this.icon,
    required this.info,
  });

  final String label;
  final String value;
  final String unit;
  final Color tone;
  final IconData icon;
  final String info;
}

/// Inline greeting banner used inside the late / half-day dialogs.
/// Mirrors the visual style of the green snackbar shown on the
/// happy path (emoji + headline + subtitle, emerald-tinted) so the
/// experience reads as "friendly hello first, status info second"
/// regardless of whether the day got marked half-day or pending.
///
/// Why this exists: the snackbar is layered BENEATH the dialog
/// barrier, so a late employee never saw the greeting. Embedding
/// it in the dialog content guarantees it's visible. See the
/// 2026-05-25 Divya repro in attendance.dart check-in flow.
class _GreetingBanner extends StatelessWidget {
  final Greeting greeting;
  const _GreetingBanner({required this.greeting});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: kEmerald.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: kEmerald.withValues(alpha: 0.35)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(greeting.emoji, style: const TextStyle(fontSize: 20)),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  greeting.headline,
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: kEmeraldDark,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  greeting.subtitle,
                  style: const TextStyle(
                    fontSize: 11.5,
                    height: 1.35,
                    color: kEmeraldDark,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
