import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:permission_handler/permission_handler.dart' as ph;

import '../api.dart';
import '../auth.dart';
import '../greeting.dart';
import '../theme.dart';

/// Full-screen "shared phone" attendance kiosk. Activated when the
/// logged-in user has `kiosk_mode == true` (typically a phone left at
/// the kitchen entrance). Shows the whole company's active roster as a
/// grid; tapping a tile opens a camera+GPS check-in/out flow for THAT
/// employee. Backend gates the POST behind /admin/attendance/check-in
/// and /admin/attendance/check-out which already accept kiosk-mode
/// users (see PayrollWeb.AttendanceController.can_team_checkin?/1).
///
/// Mirrors the web's /kiosk-mode page one-to-one so a kitchen team can
/// share either a browser PWA or this Flutter APK — same backend, same
/// rules, same per-employee status. Single source of truth: an
/// employee who taps in via their own phone shows as "Checked In" here
/// too, and vice versa.
class KioskScreen extends StatefulWidget {
  const KioskScreen({super.key});

  @override
  State<KioskScreen> createState() => _KioskScreenState();
}

class _KioskScreenState extends State<KioskScreen> {
  bool _loading = true;
  bool _refreshing = false;
  String? _err;
  List<_Employee> _employees = const [];
  Map<int, _TodayStatus> _statuses = const {};
  String _filter = '';
  Timer? _autoRefresh;

  @override
  void initState() {
    super.initState();
    _load(hard: true);
    // Auto-refresh every 2 minutes so the kiosk display stays fresh
    // without anyone touching it. Matches the web kiosk's 2-min poll.
    _autoRefresh = Timer.periodic(
      const Duration(minutes: 2),
      (_) => _load(hard: false),
    );
  }

  @override
  void dispose() {
    _autoRefresh?.cancel();
    super.dispose();
  }

  Future<void> _load({required bool hard}) async {
    if (hard) {
      setState(() {
        _loading = true;
        _err = null;
      });
    } else {
      setState(() => _refreshing = true);
    }
    try {
      // Parallel fetch: roster + today's roll-call (per-employee
      // check-in/out timestamps). If one fails we still show what
      // we got.
      final futures = await Future.wait([
        Api.instance.get('/employees').catchError((e) => {'error': e}),
        Api.instance
            .get('/admin/attendance/roll-call')
            .catchError((e) => {'error': e}),
      ]);

      final rosterResp = futures[0];
      final rollCallResp = futures[1];

      if (rosterResp is Map && rosterResp['data'] is List) {
        final raw = (rosterResp['data'] as List).cast<Map<String, dynamic>>();
        _employees = raw
            // Default missing status to "active" so brand-new
            // employees (added today by the owner) appear immediately
            // — matches the web kiosk's `(e.status ?? "active")`
            // fallback.
            .where((m) => ((m['status'] as String?) ?? 'active') == 'active')
            .map(_Employee.fromJson)
            .toList();
      } else if (hard) {
        // Couldn't load on first try — show error.
        throw ApiException("Couldn't load employee list");
      }

      if (rollCallResp is Map && rollCallResp['data'] is Map) {
        final entries = ((rollCallResp['data'] as Map)['entries'] as List?) ??
            const [];
        final map = <int, _TodayStatus>{};
        for (final e in entries.cast<Map<String, dynamic>>()) {
          final id = e['employee_id'] as int?;
          if (id == null) continue;
          map[id] = _TodayStatus(
            employeeId: id,
            checkInAt: e['check_in_at'] as String?,
            checkOutAt: e['check_out_at'] as String?,
            status: e['status'] as String?,
            source: e['source'] as String?,
          );
        }
        _statuses = map;
      }

      setState(() {
        _loading = false;
        _refreshing = false;
      });
    } on ApiException catch (e) {
      setState(() {
        if (hard) _err = e.message;
        _loading = false;
        _refreshing = false;
      });
    } catch (e) {
      setState(() {
        if (hard) _err = e.toString();
        _loading = false;
        _refreshing = false;
      });
    }
  }

  Future<void> _signOut() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: context.pCard,
        title: const Text('Sign this kiosk out?'),
        content: const Text(
          "Anyone wanting to mark attendance will be blocked until "
          "you log back in with this device's phone number and OTP. "
          "Are you sure?",
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Keep signed in'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: kRose),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Sign out'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    await Auth.instance.signOut();
    if (mounted) context.go('/login');
  }

  // Pick employee → bottom-sheet with single Check In / Check Out
  // button, or "Already done" message. Mirrors the web's PickedView.
  Future<void> _onEmployeeTap(_Employee emp) async {
    final s = _statuses[emp.id];
    final state = _derivedState(s);

    if (state == _EmpState.completed) {
      // No action available — just show a friendly snackbar.
      _showSnack(
        '${emp.displayName} has already finished today. ✓',
        kEmerald,
      );
      return;
    }

    if (state == _EmpState.onLeave) {
      _showSnack(
        '${emp.displayName} is on approved leave today.',
        kIndigo,
      );
      return;
    }

    final kind = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: context.pCard,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) {
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 20, 20, 24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // Drag handle
                Center(
                  child: Container(
                    width: 36,
                    height: 4,
                    decoration: BoxDecoration(
                      color: context.pBorderSoft,
                      borderRadius: BorderRadius.circular(2),
                    ),
                  ),
                ),
                const SizedBox(height: 18),
                // Employee identity row
                Row(
                  children: [
                    _Avatar(emp: emp, size: 56),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            emp.displayName,
                            style: TextStyle(
                              color: context.pText,
                              fontSize: 18,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            '${emp.employeeCode} · ${emp.shift?.toUpperCase() ?? "—"}',
                            style: TextStyle(
                              color: context.pSubText,
                              fontSize: 12,
                              letterSpacing: 0.8,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                // Status banner
                _StatusInfoBanner(state: state, status: s),
                const SizedBox(height: 18),
                if (state == _EmpState.notYet)
                  ElevatedButton.icon(
                    icon: const Icon(Icons.login),
                    label: const Text('Check In'),
                    onPressed: () => Navigator.pop(ctx, 'in'),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: kEmerald,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 16),
                      textStyle: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                if (state == _EmpState.checkedIn)
                  ElevatedButton.icon(
                    icon: const Icon(Icons.logout),
                    label: const Text('Check Out'),
                    onPressed: () => Navigator.pop(ctx, 'out'),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: kRose,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 16),
                      textStyle: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                if (state == _EmpState.markedAbsent ||
                    state == _EmpState.markedHalf)
                  ElevatedButton.icon(
                    // Override: real check-in clears the synthetic
                    // admin-mark on the backend (see Attendance.check_in/2
                    // — detects synthetic 09:30 IST stamp and drops the
                    // log + matching leave_request before recording the
                    // real check-in). Same "in" kind as a normal tap.
                    icon: const Icon(Icons.refresh),
                    label: const Text('Override → Check In'),
                    onPressed: () => Navigator.pop(ctx, 'in'),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: kIndigo,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 16),
                      textStyle: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                const SizedBox(height: 8),
                TextButton(
                  onPressed: () => Navigator.pop(ctx),
                  child: Text(
                    'Cancel',
                    style: TextStyle(color: context.pSubText),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );

    if (kind == null) return;
    await _markAttendance(emp, kind);
  }

  // Camera + GPS + POST flow. Same shape as attendance.dart's _check()
  // but routes to the admin (team) endpoints and includes
  // employee_id in the form fields.
  Future<void> _markAttendance(_Employee emp, String kind) async {
    // Block the UI with a non-dismissible spinner while we work.
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => _busyDialog('Opening camera…'),
    );

    try {
      // 1. Location permission
      var locPerm = await Geolocator.checkPermission();
      if (locPerm == LocationPermission.denied) {
        locPerm = await Geolocator.requestPermission();
      }
      if (locPerm == LocationPermission.denied ||
          locPerm == LocationPermission.deniedForever) {
        if (mounted) Navigator.of(context, rootNavigator: true).pop();
        if (!mounted) return;
        await _showPermissionDialog(
          title: 'Location permission needed',
          body:
              "Kiosk check-in needs the phone's location. Tap \"Open settings\" "
              "and turn ON Location for Amigo PayRoll, then try again.",
          permanent: locPerm == LocationPermission.deniedForever,
        );
        return;
      }

      final serviceOk = await Geolocator.isLocationServiceEnabled();
      if (!serviceOk) {
        if (mounted) Navigator.of(context, rootNavigator: true).pop();
        if (!mounted) return;
        await _showPermissionDialog(
          title: 'Turn on GPS',
          body:
              "Your phone's location service (GPS) is off. Pull down the "
              "notification shade and tap the Location icon, then try again.",
          permanent: false,
        );
        return;
      }

      // 2. Camera permission
      var camStatus = await ph.Permission.camera.status;
      if (!camStatus.isGranted) {
        camStatus = await ph.Permission.camera.request();
      }
      if (camStatus.isPermanentlyDenied || camStatus.isRestricted) {
        if (mounted) Navigator.of(context, rootNavigator: true).pop();
        if (!mounted) return;
        await _showPermissionDialog(
          title: 'Camera permission needed',
          body:
              "Kiosk check-in needs a selfie. Camera access is currently "
              "blocked. Tap \"Open settings\" and turn ON Camera for "
              "Amigo PayRoll, then try again.",
          permanent: true,
        );
        return;
      }
      if (!camStatus.isGranted) {
        if (mounted) Navigator.of(context, rootNavigator: true).pop();
        _showSnack(
          'Camera permission was not granted. Tap the employee again and choose Allow.',
          kRose,
        );
        return;
      }

      // 3. Selfie — front camera default. The team-leader holds the
      // phone up so the EMPLOYEE is in frame (this is the audit trail).
      final picker = ImagePicker();
      final shot = await picker.pickImage(
        source: ImageSource.camera,
        preferredCameraDevice: CameraDevice.front,
        imageQuality: 70,
        maxWidth: 1080,
      );
      if (shot == null) {
        if (!mounted) return;
        Navigator.of(context, rootNavigator: true).pop();
        // Camera permission was granted — this is a real cancel.
        _showSnack('Selfie not taken. Try again when ready.', context.pSubText);
        return;
      }

      // 4. GPS fix (high accuracy, fallback to last known)
      Position pos;
      try {
        pos = await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(
            accuracy: LocationAccuracy.high,
          ),
        ).timeout(const Duration(seconds: 20));
      } catch (_) {
        final last = await Geolocator.getLastKnownPosition();
        if (last == null) {
          if (mounted) Navigator.of(context, rootNavigator: true).pop();
          if (!mounted) return;
          await _showPermissionDialog(
            title: 'Could not get your location',
            body:
                'GPS could not get a fix. Step near a window or go outside '
                'briefly, then try check-in again.',
            permanent: false,
          );
          return;
        }
        pos = last;
      }

      // Replace the "opening camera" spinner with "submitting".
      if (mounted) Navigator.of(context, rootNavigator: true).pop();
      if (!mounted) return;
      showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (_) => _busyDialog('Marking ${emp.displayName} as ${kind == 'in' ? 'checked in' : 'checked out'}…'),
      );

      final fields = <String, String>{
        'employee_id': emp.id.toString(),
        'latitude': pos.latitude.toString(),
        'longitude': pos.longitude.toString(),
        'accuracy': pos.accuracy.toString(),
      };

      final endpoint = kind == 'in'
          ? '/admin/attendance/check-in'
          : '/admin/attendance/check-out';

      dynamic resp;
      try {
        resp = await Api.instance.upload(
          endpoint,
          file: File(shot.path),
          fileField: 'selfie',
          fields: fields,
        );
      } on ApiException catch (e) {
        // Late check-in → ask for a reason and retry. Mirrors the
        // per-user app's needs_reason flow exactly.
        if (e.code == 'already_completed_today' ||
            e.message.toLowerCase().contains('already completed')) {
          if (mounted) Navigator.of(context, rootNavigator: true).pop();
          _showSnack(
            "${emp.displayName} has already finished today. ✓",
            kEmerald,
          );
          await _load(hard: false);
          return;
        }
        if (kind == 'out' && e.code == 'early_checkout_reason_required') {
          // Kitchen kiosk-mode employee tapping their own check-out
          // before the 8h minimum. Backend trips the gate; we prompt
          // exactly like the per-user app's flow.
          if (mounted) Navigator.of(context, rootNavigator: true).pop();
          if (!mounted) return;
          final hoursWorked = (e.body?['hours_worked'] as num?)?.toDouble();
          final required = (e.body?['required_hours'] as num?)?.toInt() ?? 8;
          final reason = await _askReason(
            emp,
            mode: 'early_out',
            hoursWorked: hoursWorked,
            requiredHours: required,
          );
          if (reason == null) return;
          if (!mounted) return;
          showDialog<void>(
            context: context,
            barrierDismissible: false,
            builder: (_) => _busyDialog('Submitting early checkout…'),
          );
          resp = await Api.instance.upload(
            endpoint,
            file: File(shot.path),
            fileField: 'selfie',
            fields: {...fields, 'early_checkout_reason': reason},
          );
        } else if (e.code == 'window_closed' ||
            e.code == 'needs_reason' ||
            e.message.toLowerCase().contains('reason') ||
            e.message.toLowerCase().contains('window')) {
          if (mounted) Navigator.of(context, rootNavigator: true).pop();
          if (!mounted) return;
          final reason = await _askReason(emp);
          if (reason == null) return;
          if (!mounted) return;
          showDialog<void>(
            context: context,
            barrierDismissible: false,
            builder: (_) => _busyDialog('Submitting with reason…'),
          );
          resp = await Api.instance.upload(
            endpoint,
            file: File(shot.path),
            fileField: 'selfie',
            fields: {...fields, 'late_reason': reason},
          );
        } else {
          rethrow;
        }
      }

      // Dismiss the busy dialog.
      if (mounted) Navigator.of(context, rootNavigator: true).pop();

      // Greeting — friendly confirmation. The same Greeting helper the
      // per-user app uses, but addressed to the EMPLOYEE, not the
      // device's user. Half-day / pending-review banners are shown via
      // snackbar (no full dialog — the kiosk is meant for quick taps).
      final greeting = kind == 'in'
          ? checkInGreeting(emp.displayName)
          : checkOutGreeting(emp.displayName);
      final autoHalfDay = resp is Map && resp['auto_half_day'] == true;
      final needsReview = resp is Map && resp['needs_review'] == true;
      _showGreeting(greeting, autoHalfDay: autoHalfDay, needsReview: needsReview);
      await _load(hard: false);
    } catch (e) {
      // Make sure the spinner is gone before showing anything else.
      if (mounted) {
        try {
          Navigator.of(context, rootNavigator: true).pop();
        } catch (_) {}
      }
      final msg = e.toString();
      _showSnack('Failed: $msg', kRose);
    }
  }

  Widget _busyDialog(String msg) {
    return Dialog(
      backgroundColor: context.pCard,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 20, 20, 20),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const CircularProgressIndicator(strokeWidth: 2.5),
            const SizedBox(width: 16),
            Flexible(
              child: Text(
                msg,
                style: TextStyle(color: context.pText, fontSize: 14),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _showPermissionDialog({
    required String title,
    required String body,
    required bool permanent,
  }) async {
    return showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) {
        return AlertDialog(
          backgroundColor: context.pCard,
          title: Text(title, style: const TextStyle(color: kRose)),
          content: Text(body),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('OK'),
            ),
            ElevatedButton.icon(
              icon: const Icon(Icons.settings, size: 16),
              label: const Text('Open settings'),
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

  Future<String?> _askReason(
    _Employee emp, {
    String mode = 'late_in',
    double? hoursWorked,
    int? requiredHours,
  }) async {
    final isEarlyOut = mode == 'early_out';
    // Reason chips — identical wording to the per-user app's _askReason.
    // "Came on time, forgot to mark attendance" was listed first per
    // Divya's 2026-05-26 feedback (most common kitchen scenario). For
    // the kiosk that's even more relevant — the team-leader is marking
    // someone who probably DID show up on time but forgot to tap.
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
    String? selected;
    final ctrl = TextEditingController();
    final dialogTitle = isEarlyOut
        ? 'Leaving early — ${emp.displayName}'
        : 'Late check-in — ${emp.displayName}';
    final dialogIntro = isEarlyOut
        ? (hoursWorked != null
            ? "${emp.displayName} has worked ${hoursWorked.toStringAsFixed(1)} hours today. "
                "Pick a reason — owner will be notified."
            : "Pick a reason for leaving early — owner will be notified.")
        : "Past the shift cutoff. Pick a reason — admin will review.";
    return showDialog<String>(
      context: context,
      builder: (ctx) {
        return StatefulBuilder(builder: (ctx, set) {
          // Pad the dialog up by the on-screen keyboard height so the
          // text-field + Submit button never get hidden when the user
          // taps to type. Same fix as the per-user attendance dialog.
          final kb = MediaQuery.of(ctx).viewInsets.bottom;
          return AlertDialog(
            backgroundColor: context.pBg,
            title: Text(
              dialogTitle,
              style: const TextStyle(color: kAmber, fontSize: 14),
            ),
            insetPadding: EdgeInsets.fromLTRB(16, 24, 16, 24 + kb),
            contentPadding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
            content: SizedBox(
              width: 380,
              child: SingleChildScrollView(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(
                    dialogIntro,
                    style: TextStyle(color: context.pSubText, fontSize: 12),
                  ),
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
                    textInputAction: TextInputAction.done,
                    onChanged: (_) => set(() {}),
                    onEditingComplete: () => FocusScope.of(ctx).unfocus(),
                    decoration: InputDecoration(
                      hintText: selected == 'Other'
                          ? 'Tell us more *'
                          : 'Add a note',
                    ),
                  ),
                ]),
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, null),
                child: const Text('Cancel'),
              ),
              ElevatedButton(
                onPressed: () {
                  if (selected == null) return;
                  if (selected == 'Other' && ctrl.text.trim().isEmpty) return;
                  final note = ctrl.text.trim();
                  final reason = selected == 'Other'
                      ? note
                      : note.isEmpty
                          ? selected!
                          : '$selected — $note';
                  Navigator.pop(ctx, reason);
                },
                child: const Text('Submit'),
              ),
            ],
          );
        });
      },
    );
  }

  void _showSnack(String message, Color color) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).hideCurrentSnackBar();
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        backgroundColor: color,
        behavior: SnackBarBehavior.floating,
        margin: const EdgeInsets.all(12),
        shape:
            RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        duration: const Duration(seconds: 4),
        content: Text(
          message,
          style: const TextStyle(color: Colors.white, fontSize: 14),
        ),
      ),
    );
  }

  void _showGreeting(
    Greeting g, {
    required bool autoHalfDay,
    required bool needsReview,
  }) {
    if (!mounted) return;
    // Centered modal greeting (replaces the previous bottom snackbar).
    // The kitchen team-leader said the bottom snackbar was easy to
    // miss when they tapped the next employee right after marking
    // attendance — a centered dialog with the emoji + headline grabs
    // attention and auto-dismisses after 2.2s so the next person can
    // tap without anyone clicking OK.
    //
    // Half-day / pending-review still ride along but as a tinted pill
    // INSIDE the dialog instead of changing the whole background —
    // keeps the friendly emerald palette dominant for the common case.
    final Color accent = autoHalfDay || needsReview ? kAmber : kEmerald;
    final String? statusNote = autoHalfDay
        ? 'Logged as HALF DAY (3+ hrs late).'
        : needsReview
            ? 'Late — admin will review.'
            : null;

    showDialog<void>(
      context: context,
      barrierDismissible: true,
      barrierColor: Colors.black.withValues(alpha: 0.45),
      builder: (ctx) {
        Future.delayed(const Duration(milliseconds: 2200), () {
          if (Navigator.of(ctx, rootNavigator: true).canPop()) {
            Navigator.of(ctx, rootNavigator: true).pop();
          }
        });
        return Dialog(
          backgroundColor: context.pCard,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(22),
          ),
          insetPadding: const EdgeInsets.symmetric(horizontal: 28),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(24, 24, 24, 20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 80,
                  height: 80,
                  decoration: BoxDecoration(
                    color: accent.withValues(alpha: 0.15),
                    shape: BoxShape.circle,
                  ),
                  alignment: Alignment.center,
                  child: Text(g.emoji, style: const TextStyle(fontSize: 44)),
                ),
                const SizedBox(height: 14),
                Text(
                  g.headline,
                  style: TextStyle(
                    color: context.pText,
                    fontSize: 19,
                    fontWeight: FontWeight.w800,
                  ),
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 4),
                Text(
                  g.subtitle,
                  style: TextStyle(
                    color: context.pSubText,
                    fontSize: 13,
                  ),
                  textAlign: TextAlign.center,
                ),
                if (statusNote != null) ...[
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.symmetric(
                        horizontal: 12, vertical: 6),
                    decoration: BoxDecoration(
                      color: accent.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(
                          color: accent.withValues(alpha: 0.35)),
                    ),
                    child: Text(
                      statusNote,
                      style: TextStyle(
                        color: accent,
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        letterSpacing: 0.5,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final me = Auth.instance.me;
    return Scaffold(
      backgroundColor: context.pBg,
      // The late/early-reason dialog pads itself above the keyboard
      // (insetPadding + viewInsets). Without this flag the WHOLE
      // roster grid also squeezed up every time the keyboard opened —
      // jarring on the shared kitchen phone. Himanshu 2026-06-11.
      resizeToAvoidBottomInset: false,
      appBar: AppBar(
        backgroundColor: context.pCard,
        elevation: 0,
        title: Row(children: [
          const Icon(Icons.smartphone, size: 18, color: kIndigo),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  me?.name ?? 'Team phone',
                  style: TextStyle(
                    color: context.pText,
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                Text(
                  me?.companyName ?? '—',
                  style: TextStyle(
                    color: context.pSubText,
                    fontSize: 11,
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
        ]),
        actions: [
          IconButton(
            tooltip: 'Refresh',
            icon: _refreshing
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.refresh),
            onPressed: _refreshing ? null : () => _load(hard: false),
          ),
          IconButton(
            tooltip: 'Sign out',
            icon: const Icon(Icons.logout, color: kRose),
            onPressed: _signOut,
          ),
        ],
      ),
      body: _buildBody(),
    );
  }

  Widget _buildBody() {
    if (_loading) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_err != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(_err!, style: const TextStyle(color: kRose)),
              const SizedBox(height: 16),
              ElevatedButton(
                onPressed: () => _load(hard: true),
                child: const Text('Retry'),
              ),
            ],
          ),
        ),
      );
    }

    final q = _filter.trim().toLowerCase();
    final filtered = q.isEmpty
        ? _employees
        : _employees.where((e) {
            return e.employeeCode.toLowerCase().contains(q) ||
                e.displayName.toLowerCase().contains(q);
          }).toList();

    return Column(
      children: [
        // Header chip + search
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                padding: const EdgeInsets.symmetric(
                    horizontal: 12, vertical: 10),
                decoration: BoxDecoration(
                  color: kIndigo.withValues(alpha: 0.08),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: kIndigo.withValues(alpha: 0.2)),
                ),
                child: Row(children: [
                  const Icon(Icons.touch_app, color: kIndigo, size: 18),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Tap your name to mark attendance · ${_employees.length} active',
                      style: TextStyle(
                        color: context.pText,
                        fontSize: 12,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ]),
              ),
              const SizedBox(height: 10),
              TextField(
                onChanged: (v) => setState(() => _filter = v),
                style: TextStyle(color: context.pText, fontSize: 14),
                decoration: InputDecoration(
                  isDense: true,
                  prefixIcon: const Icon(Icons.search, size: 18),
                  hintText: 'Search by name or code…',
                  hintStyle: TextStyle(color: context.pMuted, fontSize: 13),
                  filled: true,
                  fillColor: context.pCard,
                  contentPadding: const EdgeInsets.symmetric(
                      horizontal: 12, vertical: 12),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(10),
                    borderSide: BorderSide(color: context.pBorderSoft),
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(10),
                    borderSide: BorderSide(color: kIndigo, width: 1.5),
                  ),
                ),
              ),
            ],
          ),
        ),
        Expanded(
          child: filtered.isEmpty
              ? Center(
                  child: Text(
                    q.isEmpty
                        ? 'No active employees yet. Pull to refresh.'
                        : 'No employees match "$q".',
                    style: TextStyle(color: context.pSubText),
                  ),
                )
              : RefreshIndicator(
                  onRefresh: () => _load(hard: false),
                  child: _gridBody(filtered, q),
                ),
        ),
      ],
    );
  }

  /// Renders the employee grid. When the search box is empty, splits
  /// the list into two visually distinct sections — MORNING TEAM ☀️
  /// then EVENING TEAM 🌙 — so the team-leader can scan only the
  /// relevant shift instead of one mixed alphabetical wall. When the
  /// search box has a query, sections are dropped and matches show
  /// flat so the user sees all hits at once regardless of shift.
  Widget _gridBody(List<_Employee> filtered, String q) {
    final morning =
        filtered.where((e) => (e.shift ?? '') == 'morning').toList();
    final evening =
        filtered.where((e) => (e.shift ?? '') == 'evening').toList();
    final other = filtered
        .where((e) => !(['morning', 'evening'].contains(e.shift ?? '')))
        .toList();

    // Searching → flat grid, no section split (less visual noise).
    if (q.isNotEmpty) {
      return _flatGrid(filtered);
    }

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
      children: [
        if (morning.isNotEmpty) ...[
          _sectionHeader('☀️', 'MORNING TEAM', morning.length, kAmber),
          const SizedBox(height: 8),
          _innerGrid(morning),
          const SizedBox(height: 18),
        ],
        if (evening.isNotEmpty) ...[
          _sectionHeader('🌙', 'EVENING TEAM', evening.length, kIndigo),
          const SizedBox(height: 8),
          _innerGrid(evening),
          const SizedBox(height: 18),
        ],
        if (other.isNotEmpty) ...[
          // Defensive bucket: catches shift codes that aren't kitchen
          // morning/evening if the backend filter ever loosens (e.g.
          // a multi-team kiosk in future). Currently the kiosk-only
          // /employees filter only returns morning + evening so this
          // section should never render. Kept so the team-leader
          // never sees an "invisible" employee.
          _sectionHeader('🔹', 'OTHER', other.length, context.pMuted),
          const SizedBox(height: 8),
          _innerGrid(other),
          const SizedBox(height: 18),
        ],
      ],
    );
  }

  Widget _innerGrid(List<_Employee> list) {
    return GridView.builder(
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 2,
        mainAxisSpacing: 10,
        crossAxisSpacing: 10,
        childAspectRatio: 0.95,
      ),
      itemCount: list.length,
      itemBuilder: (ctx, i) {
        final emp = list[i];
        final s = _statuses[emp.id];
        final state = _derivedState(s);
        return _EmpCard(
          emp: emp,
          state: state,
          status: s,
          onTap: () => _onEmployeeTap(emp),
        );
      },
    );
  }

  Widget _flatGrid(List<_Employee> list) {
    return GridView.builder(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 2,
        mainAxisSpacing: 10,
        crossAxisSpacing: 10,
        childAspectRatio: 0.95,
      ),
      itemCount: list.length,
      itemBuilder: (ctx, i) {
        final emp = list[i];
        final s = _statuses[emp.id];
        final state = _derivedState(s);
        return _EmpCard(
          emp: emp,
          state: state,
          status: s,
          onTap: () => _onEmployeeTap(emp),
        );
      },
    );
  }

  /// Visually anchors each section of the grid. Big emoji + label +
  /// count pill on a tinted bar. Tone matches the section (amber for
  /// morning, indigo for evening, muted slate for fallback).
  Widget _sectionHeader(String emoji, String label, int count, Color tone) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.10),
        border: Border.all(color: tone.withValues(alpha: 0.30)),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        children: [
          Text(emoji, style: const TextStyle(fontSize: 16)),
          const SizedBox(width: 8),
          Text(
            label,
            style: TextStyle(
              color: tone,
              fontSize: 12,
              fontWeight: FontWeight.w800,
              letterSpacing: 1.2,
            ),
          ),
          const SizedBox(width: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
            decoration: BoxDecoration(
              color: tone.withValues(alpha: 0.22),
              borderRadius: BorderRadius.circular(999),
            ),
            child: Text(
              '$count',
              style: TextStyle(
                color: tone,
                fontSize: 11,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

// ─── Models ───────────────────────────────────────────────────────────────

enum _EmpState { notYet, checkedIn, completed, markedAbsent, markedHalf, onLeave }

// Derive UI state from the roll-call entry. Order matters: the admin-marked
// statuses ("absent" / "half_day") have a synthetic 09:30 IST check_in_at
// stamped by mark_daily on the backend, so we MUST check the status field
// before falling back to the "check_in_at present → checkedIn" rule.
// Otherwise admin's "absent" mark renders as a green "CHECKED IN" badge
// (which mislead Shashank on 2026-06-02 — kiosk showed Nandani as
// "CHECKED IN · 9:30 AM" when she'd actually been marked absent in error).
_EmpState _derivedState(_TodayStatus? s) {
  if (s == null) return _EmpState.notYet;
  switch (s.status) {
    case 'absent':
      // Leave-trumps-absent (Divya 2026-06-11): an "absent" produced by
      // an APPROVED LEAVE (source == "leave") is a holiday, not a
      // no-show — render the indigo ON LEAVE badge, not the rose
      // override one.
      return s.source == 'leave'
          ? _EmpState.onLeave
          : _EmpState.markedAbsent;
    case 'half_day':
      return _EmpState.markedHalf;
    case 'leave':
    case 'half_day_leave':
      return _EmpState.onLeave;
    case 'pending_leave':
    case 'pending_half_leave':
      // Leave filed but NOT approved yet — the request may still be
      // rejected and the employee may well turn up. Keep the card
      // tappable like a normal not-yet check-in.
      return _EmpState.notYet;
    default:
      // Real check-in path: status was "present" or "pending_review" or
      // "no_record". Use check_in_at / check_out_at to pick the tile.
      if (s.checkInAt != null && s.checkOutAt != null) {
        return _EmpState.completed;
      }
      if (s.checkInAt != null) return _EmpState.checkedIn;
      return _EmpState.notYet;
  }
}

class _Employee {
  _Employee({
    required this.id,
    required this.employeeCode,
    this.userName,
    this.shift,
    this.avatarUrl,
  });

  final int id;
  final String employeeCode;
  final String? userName;
  final String? shift;
  final String? avatarUrl;

  String get displayName =>
      (userName != null && userName!.trim().isNotEmpty)
          ? userName!.trim()
          : employeeCode;

  String? get avatarFullUrl {
    final u = avatarUrl;
    if (u == null || u.isEmpty) return null;
    if (u.startsWith('http')) return u;
    return 'https://payroll.amigo.gg$u';
  }

  factory _Employee.fromJson(Map<String, dynamic> j) {
    final user = j['user'] as Map<String, dynamic>?;
    return _Employee(
      id: j['id'] as int,
      employeeCode: j['employee_code'] as String? ?? '—',
      userName: user?['name'] as String?,
      shift: j['shift'] as String?,
      avatarUrl: user?['avatar_url'] as String?,
    );
  }
}

class _TodayStatus {
  _TodayStatus({
    required this.employeeId,
    this.checkInAt,
    this.checkOutAt,
    this.status,
    this.source,
  });
  final int employeeId;
  final String? checkInAt;
  final String? checkOutAt;
  final String? status;
  // "log" | "leave" | "none" — who produced the status. "absent" with
  // source "leave" = APPROVED LEAVE day, not a no-show.
  final String? source;
}

// ─── Sub-widgets ─────────────────────────────────────────────────────────

class _EmpCard extends StatelessWidget {
  const _EmpCard({
    required this.emp,
    required this.state,
    required this.status,
    required this.onTap,
  });

  final _Employee emp;
  final _EmpState state;
  final _TodayStatus? status;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final (badgeColor, badgeText) = switch (state) {
      _EmpState.notYet => (context.pMuted, 'TAP TO CHECK IN'),
      _EmpState.checkedIn => (kEmerald, 'CHECKED IN'),
      _EmpState.completed => (context.pSubText, 'DONE ✓'),
      _EmpState.markedAbsent => (kRose, 'MARKED ABSENT · TAP TO OVERRIDE'),
      _EmpState.markedHalf => (kAmber, 'MARKED HALF · TAP TO OVERRIDE'),
      _EmpState.onLeave => (kIndigo, 'ON LEAVE'),
    };

    final Color borderColor = switch (state) {
      _EmpState.checkedIn => kEmerald.withValues(alpha: 0.4),
      _EmpState.markedAbsent => kRose.withValues(alpha: 0.4),
      _EmpState.markedHalf => kAmber.withValues(alpha: 0.4),
      _EmpState.onLeave => kIndigo.withValues(alpha: 0.4),
      _ => context.pBorderSoft,
    };

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: context.pCard,
          border: Border.all(color: borderColor),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            _Avatar(emp: emp, size: 56),
            const SizedBox(height: 8),
            Text(
              _firstName(emp.displayName),
              style: TextStyle(
                color: context.pText,
                fontSize: 14,
                fontWeight: FontWeight.w700,
              ),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 2),
            Text(
              emp.shift?.toUpperCase() ?? '—',
              style: TextStyle(
                color: context.pMuted,
                fontSize: 10,
                letterSpacing: 1,
              ),
            ),
            const SizedBox(height: 6),
            Container(
              padding:
                  const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              decoration: BoxDecoration(
                color: badgeColor.withValues(alpha: 0.15),
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text(
                badgeText,
                style: TextStyle(
                  color: badgeColor,
                  fontSize: 9,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.8,
                ),
              ),
            ),
            if (state == _EmpState.checkedIn && status?.checkInAt != null)
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Text(
                  'In ${_fmtTime(status!.checkInAt!)}',
                  style: TextStyle(color: context.pSubText, fontSize: 10),
                ),
              ),
            if (state == _EmpState.completed && status?.checkOutAt != null)
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Text(
                  'Out ${_fmtTime(status!.checkOutAt!)}',
                  style: TextStyle(color: context.pSubText, fontSize: 10),
                ),
              ),
          ],
        ),
      ),
    );
  }

  String _firstName(String s) {
    final t = s.trim();
    if (t.isEmpty) return '';
    return t.split(RegExp(r'\s+')).first;
  }

  String _fmtTime(String iso) {
    final dt = DateTime.tryParse(iso);
    if (dt == null) return '—';
    return DateFormat('h:mm a').format(dt.toLocal());
  }
}

class _Avatar extends StatelessWidget {
  const _Avatar({required this.emp, required this.size});
  final _Employee emp;
  final double size;

  @override
  Widget build(BuildContext context) {
    final url = emp.avatarFullUrl;
    return CircleAvatar(
      radius: size / 2,
      backgroundColor: kIndigo.withValues(alpha: 0.18),
      backgroundImage: url == null ? null : NetworkImage(url),
      child: url == null
          ? Text(
              _initials(emp.displayName),
              style: TextStyle(
                color: kIndigoSoft,
                fontSize: size * 0.32,
                fontWeight: FontWeight.w700,
              ),
            )
          : null,
    );
  }

  String _initials(String name) {
    final parts = name.trim().split(RegExp(r'\s+'));
    return parts
        .take(2)
        .map((p) => p.isNotEmpty ? p[0] : '')
        .join()
        .toUpperCase();
  }
}

class _StatusInfoBanner extends StatelessWidget {
  const _StatusInfoBanner({required this.state, required this.status});
  final _EmpState state;
  final _TodayStatus? status;

  @override
  Widget build(BuildContext context) {
    String body;
    Color color;
    IconData icon;
    switch (state) {
      case _EmpState.notYet:
        body = 'Not checked in yet.';
        color = context.pMuted;
        icon = Icons.schedule;
        break;
      case _EmpState.checkedIn:
        final t = status?.checkInAt;
        body = t != null
            ? 'Checked in at ${DateFormat('h:mm a').format(DateTime.parse(t).toLocal())}'
            : 'Currently checked in.';
        color = kEmerald;
        icon = Icons.check_circle;
        break;
      case _EmpState.completed:
        final tIn = status?.checkInAt;
        final tOut = status?.checkOutAt;
        body = (tIn != null && tOut != null)
            ? 'Worked ${DateFormat('h:mm a').format(DateTime.parse(tIn).toLocal())} → ${DateFormat('h:mm a').format(DateTime.parse(tOut).toLocal())}'
            : 'Day complete.';
        color = context.pSubText;
        icon = Icons.task_alt;
        break;
      case _EmpState.markedAbsent:
        body =
            'Marked ABSENT by admin. Tap Check In to override — admin\'s mark gets cleared.';
        color = kRose;
        icon = Icons.cancel;
        break;
      case _EmpState.markedHalf:
        body =
            'Marked HALF DAY by admin. Tap Check In to override and record full attendance.';
        color = kAmber;
        icon = Icons.timelapse;
        break;
      case _EmpState.onLeave:
        body = 'On approved leave today.';
        color = kIndigo;
        icon = Icons.beach_access;
        break;
    }
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.10),
        border: Border.all(color: color.withValues(alpha: 0.3)),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(children: [
        Icon(icon, color: color, size: 16),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            body,
            style: TextStyle(color: color, fontSize: 12),
          ),
        ),
      ]),
    );
  }
}
