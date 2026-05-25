import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../api.dart';
import '../auth.dart';
import '../i18n.dart';
import '../services/push_notifications.dart';
import '../services/update_checker.dart';
import '../theme.dart';
import '../widgets/update_available_sheet.dart';
import 'admin/admin_daily_attendance.dart';
import 'admin/admin_employees.dart';
import 'admin/admin_pay_runs.dart';
import 'attendance.dart';
import 'dashboard.dart';
import 'profile.dart';
import 'reimbursements.dart';

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});
  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _idx = 0;
  int _unread = 0;
  Timer? _pollTimer;

  @override
  void initState() {
    super.initState();
    _pollUnread();
    _pollTimer = Timer.periodic(const Duration(seconds: 45), (_) => _pollUnread());

    // Check for an APK update on first frame after the shell mounts.
    // Throttled to once / 6h in SharedPreferences so a kitchen staff
    // member opening the app 30 times a day only checks once. Runs
    // post-frame so the version manifest GET doesn't block the first
    // paint of the dashboard.
    WidgetsBinding.instance.addPostFrameCallback((_) => _maybePromptUpdate());

    // Initialise Firebase + register the FCM token. Async and
    // failure-tolerant — if Firebase isn't wired in yet, this is
    // a no-op and the rest of the app doesn't care.
    WidgetsBinding.instance.addPostFrameCallback(
      (_) => PushNotifications.instance.bootstrap(),
    );
  }

  Future<void> _maybePromptUpdate() async {
    final update = await UpdateChecker.check();
    if (update == null || !mounted) return;
    await UpdateAvailableSheet.show(context, update);
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    super.dispose();
  }

  Future<void> _pollUnread() async {
    try {
      final r = await Api.instance.get('/notifications/unread-count');
      if (!mounted) return;
      final n = (r is Map && r['data'] is Map)
          ? (r['data']['count'] as int? ?? 0)
          : 0;
      setState(() => _unread = n);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final me = Auth.instance.me;
    final t = I18n.of(context);
    final isAdmin = me?.isAdmin == true;

    final tabs = isAdmin
        ? [
            (Icons.dashboard_outlined, Icons.dashboard, t.tr('Home')),
            (Icons.fact_check_outlined, Icons.fact_check, t.tr('Daily')),
            (Icons.people_outline, Icons.people, t.tr('Employees')),
            (Icons.receipt_long_outlined, Icons.receipt_long, t.tr('Claims')),
            (Icons.payments_outlined, Icons.payments, t.tr('Pay Runs')),
            (Icons.person_outline, Icons.person, t.tr('Profile')),
          ]
        : [
            // Employees: Home + Attendance + Claims + Profile. Claims
            // was added once Reimbursements shipped on web (2026-05-16)
            // so kitchen staff can file expenses from their phone.
            (Icons.dashboard_outlined, Icons.dashboard, t.tr('Home')),
            (Icons.access_time_outlined, Icons.access_time, t.tr('Attendance')),
            (Icons.receipt_long_outlined, Icons.receipt_long, t.tr('Claims')),
            (Icons.person_outline, Icons.person, t.tr('Profile')),
          ];

    // Bottom-nav switcher exposed to the Dashboard so the owner's
    // "Approvals / Employees / Pay Runs" tiles can jump to those
    // tabs without pushing a new route on top of the shell. The
    // safeIdx clamp below catches any out-of-range values.
    void changeTab(int i) {
      if (!mounted) return;
      setState(() => _idx = i);
    }

    final screens = isAdmin
        ? [
            DashboardScreen(onChangeTab: changeTab),
            const AdminDailyAttendanceScreen(),
            const AdminEmployeesScreen(),
            const ReimbursementsScreen(),
            const AdminPayRunsScreen(),
            const ProfileScreen(),
          ]
        : const [
            DashboardScreen(),
            AttendanceScreen(),
            ReimbursementsScreen(),
            ProfileScreen(),
          ];

    // Clamp idx if it exceeds new tab list (e.g. when role changes)
    final safeIdx = _idx.clamp(0, screens.length - 1);

    return Scaffold(
      appBar: AppBar(
        title: Text(me?.companyName ?? "Amigo's PayRoll"),
        actions: [
          // Theme toggle: cycles light → dark → system. Icon reflects the
          // CURRENT resolved theme (sun on light, moon on dark) with a
          // small "A" badge when on "system" mode.
          AnimatedBuilder(
            animation: ThemeNotifier.instance,
            builder: (ctx, _) {
              final mode = ThemeNotifier.instance.mode;
              final isDark = Theme.of(ctx).brightness == Brightness.dark;
              return IconButton(
                tooltip: 'Theme: ${mode.name}',
                icon: Stack(clipBehavior: Clip.none, children: [
                  Icon(isDark ? Icons.dark_mode_outlined : Icons.light_mode_outlined),
                  if (mode == ThemeMode.system)
                    Positioned(
                      right: -4,
                      bottom: -4,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 3, vertical: 1),
                        decoration: BoxDecoration(
                          color: ctx.pBorder,
                          borderRadius: BorderRadius.circular(3),
                        ),
                        child: Text(
                          'A',
                          style: TextStyle(
                            fontSize: 8,
                            fontWeight: FontWeight.w700,
                            color: ctx.pText,
                          ),
                        ),
                      ),
                    ),
                ]),
                onPressed: () => ThemeNotifier.instance.toggle(),
              );
            },
          ),
          // Notification bell with unread badge
          IconButton(
            tooltip: t.tr('Notifications'),
            icon: _unread > 0
                ? Badge(
                    label: Text(_unread > 99 ? '99+' : '$_unread'),
                    child: const Icon(Icons.notifications_outlined),
                  )
                : const Icon(Icons.notifications_outlined),
            onPressed: () async {
              await context.push('/notifications');
              _pollUnread();
            },
          ),
          // Avatar shortcut to profile
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: InkWell(
              borderRadius: BorderRadius.circular(20),
              onTap: () => setState(() => _idx = tabs.length - 1),
              child: Padding(
                padding: const EdgeInsets.all(6),
                child: CircleAvatar(
                  radius: 14,
                  backgroundColor: kIndigo.withValues(alpha: 0.2),
                  backgroundImage: me?.avatarFullUrl != null
                      ? NetworkImage(me!.avatarFullUrl!)
                      : null,
                  child: me?.avatarFullUrl == null
                      ? Text(
                          _initials(me?.name ?? ''),
                          style: const TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w700,
                              color: kIndigoSoft),
                        )
                      : null,
                ),
              ),
            ),
          ),
        ],
      ),
      body: screens[safeIdx],
      bottomNavigationBar: NavigationBar(
        backgroundColor: context.pCard,
        indicatorColor: kIndigo.withValues(alpha: 0.15),
        selectedIndex: safeIdx,
        onDestinationSelected: (i) => setState(() => _idx = i),
        destinations: tabs.map((t) {
          return NavigationDestination(
            icon: Icon(t.$1),
            selectedIcon: Icon(t.$2, color: kIndigo),
            label: t.$3,
          );
        }).toList(),
      ),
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
