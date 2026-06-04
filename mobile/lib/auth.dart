import 'package:flutter/foundation.dart';

import 'api.dart';

class Me {
  Me({
    required this.userId,
    required this.name,
    this.email,
    this.phone,
    this.avatarUrl,
    this.role,
    this.companyId,
    this.companyName,
    this.companySlug,
    this.weeklyOffDays = const [7],
    this.kioskMode = false,
  });

  final int userId;
  final String name;
  final String? email;
  final String? phone;
  final String? avatarUrl;
  final String? role;
  final int? companyId;
  final String? companyName;
  final String? companySlug;
  // ISO weekdays (1=Mon..7=Sun) configured as non-working days for
  // this company. Drives the calendar grey-out + working-day count
  // on the leave-apply screen. Default [7] (Sunday only) preserves
  // legacy behaviour if the backend hasn't been deployed yet.
  final List<int> weeklyOffDays;
  // True when this user is a dedicated "kiosk device" — a shared
  // phone left at an entrance for the whole team to mark attendance
  // from. When set, the router skips HomeShell and lands on
  // KioskScreen instead (full-screen employee grid). Mirrors the
  // web's /kiosk-mode redirect in (app)/layout.tsx.
  final bool kioskMode;

  bool get isAdmin => role == 'admin' || role == 'owner';
  bool get isOwner => role == 'owner';

  /// True iff `date` is a weekly off day for this company.
  bool isWeeklyOff(DateTime date) => weeklyOffDays.contains(date.weekday);

  /// Returns a full URL for the avatar (handles both absolute and
  /// platform-relative paths like "/uploads/avatars/...").
  String? get avatarFullUrl {
    final u = avatarUrl;
    if (u == null || u.isEmpty) return null;
    if (u.startsWith('http')) return u;
    return 'https://payroll.amigo.gg$u';
  }

  factory Me.fromJson(Map<String, dynamic> j) {
    final user = j['user'] as Map<String, dynamic>? ?? {};
    final company = j['company'] as Map<String, dynamic>?;
    final rawDays = company == null ? null : company['weekly_off_days'];
    final days = (rawDays is List)
        ? rawDays.whereType<num>().map((n) => n.toInt()).toList()
        : <int>[7];
    return Me(
      userId: user['id'] as int,
      name: (user['name'] as String?) ?? '',
      email: user['email'] as String?,
      phone: user['phone'] as String?,
      avatarUrl: user['avatar_url'] as String?,
      role: j['role'] as String?,
      companyId: company == null ? null : company['id'] as int?,
      companyName: company == null ? null : company['name'] as String?,
      companySlug: company == null ? null : company['slug'] as String?,
      weeklyOffDays: days.isEmpty ? const [7] : days,
      kioskMode: user['kiosk_mode'] == true,
    );
  }
}

class Auth extends ChangeNotifier {
  Auth._();
  static final Auth instance = Auth._();

  Me? _me;
  bool _loading = true;
  // One-shot message displayed on the login screen the next time it
  // builds. Populated when the backend evicts the session (admin
  // toggled status from "active" to "terminated"). Cleared by the
  // login screen after rendering. Lives in-memory only — a true
  // reboot just shows the regular login form. Added 2026-06-04.
  String? _signoutReason;

  Me? get me => _me;
  bool get loading => _loading;
  bool get signedIn => _me != null;
  String? get signoutReason => _signoutReason;

  /// Pop the saved "we kicked you out because…" message. Call this
  /// from the login screen's initState; the screen renders it as a
  /// non-fatal banner and the same message will NOT appear again on
  /// the next mount.
  String? consumeSignoutReason() {
    final r = _signoutReason;
    _signoutReason = null;
    return r;
  }

  /// Called by `Api.onUnauthorized` when a request comes back 401.
  /// Forces the live session to log out and (optionally) stamps a
  /// reason on `_signoutReason` so the login screen can explain what
  /// just happened.
  Future<void> forceSignOut({String? reason}) async {
    _signoutReason = reason;
    await signOut();
  }

  Future<void> bootstrap() async {
    _loading = true;
    notifyListeners();
    try {
      final t = await Api.instance.token();
      if (t == null) {
        _me = null;
      } else {
        final res = await Api.instance.get('/me');
        _me = Me.fromJson(res as Map<String, dynamic>);
        if (_me?.companySlug != null) {
          await Api.instance.setCompanySlug(_me!.companySlug!);
        }
      }
    } catch (_) {
      _me = null;
      await Api.instance.setToken(null);
    } finally {
      _loading = false;
      notifyListeners();
    }
  }

  Future<void> refresh() async {
    final res = await Api.instance.get('/me');
    _me = Me.fromJson(res as Map<String, dynamic>);
    if (_me?.companySlug != null) {
      await Api.instance.setCompanySlug(_me!.companySlug!);
    }
    notifyListeners();
  }

  Future<void> signOut() async {
    await Api.instance.setToken(null);
    _me = null;
    notifyListeners();
  }
}
