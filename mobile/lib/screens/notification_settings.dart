import 'package:flutter/material.dart';
import 'package:permission_handler/permission_handler.dart';

import '../services/push_notifications.dart';
import '../theme.dart';

/// User-facing screen to view + manage the OS notification
/// permission. Reached from Profile → Quick links → Notification
/// settings, or by tapping the "Notifications off" banner that
/// appears on the home dashboard when permission is denied.
///
/// States:
///   • notDetermined → primary CTA: "Allow notifications" (fires
///     the OS prompt via PushNotifications.requestPermission).
///   • denied → primary CTA: "Open device settings" (opens the
///     OS settings page; we can't re-prompt once denied on
///     Android 13+). Banner reminds them to flip the toggle and
///     come back.
///   • granted → success state, button disabled.
///   • unavailable → "Push not configured yet" (Firebase init
///     failed — shouldn't reach end-users once we ship google-
///     services.json).
class NotificationSettingsScreen extends StatefulWidget {
  const NotificationSettingsScreen({super.key});

  @override
  State<NotificationSettingsScreen> createState() =>
      _NotificationSettingsScreenState();
}

class _NotificationSettingsScreenState extends State<NotificationSettingsScreen>
    with WidgetsBindingObserver {
  bool _working = false;

  @override
  void initState() {
    super.initState();
    // Listen for app lifecycle so when the user returns from the
    // OS settings page (where they may have flipped notifications
    // on), we re-check the permission and update the UI.
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      PushNotifications.instance.refreshPermission();
    }
  }

  Future<void> _handlePrimaryAction(NotificationPermission perm) async {
    if (_working) return;
    setState(() => _working = true);
    try {
      if (perm == NotificationPermission.notDetermined) {
        await PushNotifications.instance.requestPermission();
      } else if (perm == NotificationPermission.denied) {
        await openAppSettings();
      }
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: PushNotifications.instance,
      builder: (context, _) {
        final perm = PushNotifications.instance.permission;
        final status = _statusFor(perm);

        return Scaffold(
          appBar: AppBar(title: const Text('Notifications')),
          body: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              // Status hero — coloured tile that summarises whether
              // the user is reachable right now. Big number-style so
              // it answers "am I getting notifications?" instantly.
              _StatusHero(status: status),
              const SizedBox(height: 20),

              // Primary action button. Label + behaviour shift with
              // the current permission state.
              SizedBox(
                width: double.infinity,
                height: 48,
                child: ElevatedButton.icon(
                  icon: Icon(status.cta.icon, size: 18),
                  label: Text(
                    _working ? 'Working…' : status.cta.label,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  onPressed: status.cta.disabled || _working
                      ? null
                      : () => _handlePrimaryAction(perm),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: status.cta.bgColor,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10),
                    ),
                  ),
                ),
              ),

              // Helper text below the button explaining what just
              // happened or what'll happen. Keeps the CTA stand-alone
              // but doesn't leave the user wondering.
              if (status.helper != null) ...[
                const SizedBox(height: 10),
                Text(
                  status.helper!,
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.4,
                    color: context.pSubText,
                  ),
                ),
              ],

              const SizedBox(height: 28),

              // "Why turn this on?" list. Explains what categories
              // of notifications they'll get so they're not allowing
              // blind.
              Text(
                "WHAT YOU'LL RECEIVE",
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.8,
                  color: context.pMuted,
                ),
              ),
              const SizedBox(height: 8),
              const _BenefitTile(
                icon: Icons.alarm,
                title: 'Shift start reminder',
                body: '15 minutes before your shift begins, so you never forget to clock in.',
              ),
              const _BenefitTile(
                icon: Icons.event_available_outlined,
                title: 'Leave decision',
                body: 'Instant ping when your leave request is approved or needs changes.',
              ),
              const _BenefitTile(
                icon: Icons.receipt_long_outlined,
                title: 'Payslip ready',
                body: 'Your monthly payslip is generated and ready to view / download.',
              ),
              const _BenefitTile(
                icon: Icons.campaign_outlined,
                title: 'Workplace announcements',
                body: 'Holidays, policy changes and important updates from admin.',
              ),

              const SizedBox(height: 24),

              // Quiet reassurance. Critical for kitchen staff who
              // are reasonably wary of "allow notifications" because
              // of how spammy other apps are.
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: context.pBg,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: context.pBorderSoft),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(Icons.lock_outline,
                        size: 18, color: context.pSubText),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'We only send work-related pings — never promotions or ads. '
                        'You can turn this off any time from this screen.',
                        style: TextStyle(
                          fontSize: 12,
                          height: 1.45,
                          color: context.pSubText,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  // Maps permission → display copy + colours + CTA. Centralised so
  // the hero, button and helper are guaranteed consistent.
  _PermissionStatus _statusFor(NotificationPermission perm) {
    switch (perm) {
      case NotificationPermission.granted:
        return _PermissionStatus(
          headline: 'Notifications are on',
          subline: "You'll get a heads-up about shifts, leaves and payslips.",
          icon: Icons.notifications_active,
          tone: const Color(0xFF10B981),
          cta: _Cta(
            label: 'Enabled',
            icon: Icons.check_circle_outline,
            disabled: true,
            bgColor: const Color(0xFF10B981),
          ),
          helper: null,
        );

      case NotificationPermission.denied:
        return _PermissionStatus(
          headline: 'Notifications are off',
          subline: "You won't see shift reminders or leave approvals until you turn this back on.",
          icon: Icons.notifications_off_outlined,
          tone: const Color(0xFFEF4444),
          cta: _Cta(
            label: 'Open device settings',
            icon: Icons.open_in_new,
            disabled: false,
            bgColor: const Color(0xFFEF4444),
          ),
          helper:
              'Android won\'t let us re-ask after you decline. Tap the button above, find "Notifications" and turn them on, then come back to this screen.',
        );

      case NotificationPermission.notDetermined:
        return _PermissionStatus(
          headline: 'Notifications not set up yet',
          subline: 'Tap below and choose "Allow" so we can send you shift reminders.',
          icon: Icons.notifications_outlined,
          tone: const Color(0xFF4F46E5),
          cta: _Cta(
            label: 'Allow notifications',
            icon: Icons.notifications_active_outlined,
            disabled: false,
            bgColor: const Color(0xFF4F46E5),
          ),
          helper:
              'Your phone will show a permission dialog — choose "Allow". Nothing else changes.',
        );

      case NotificationPermission.unavailable:
        return _PermissionStatus(
          headline: 'Push notifications not available yet',
          subline:
              'The app build you have installed doesn\'t support push notifications. Update the app from the home screen to enable this.',
          icon: Icons.notifications_paused_outlined,
          tone: const Color(0xFF6B7280),
          cta: _Cta(
            label: 'Update the app first',
            icon: Icons.system_update_alt,
            disabled: true,
            bgColor: const Color(0xFF6B7280),
          ),
          helper: null,
        );
    }
  }
}

class _StatusHero extends StatelessWidget {
  final _PermissionStatus status;
  const _StatusHero({required this.status});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: status.tone.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: status.tone.withValues(alpha: 0.3)),
      ),
      child: Row(
        children: [
          Container(
            width: 52,
            height: 52,
            decoration: BoxDecoration(
              color: status.tone.withValues(alpha: 0.15),
              borderRadius: BorderRadius.circular(14),
            ),
            child: Icon(status.icon, color: status.tone, size: 26),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  status.headline,
                  style: TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w700,
                    color: context.pText,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  status.subline,
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.4,
                    color: context.pSubText,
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

class _BenefitTile extends StatelessWidget {
  final IconData icon;
  final String title;
  final String body;
  const _BenefitTile({
    required this.icon,
    required this.title,
    required this.body,
  });

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(
              color: const Color(0xFF4F46E5).withValues(alpha: 0.10),
              borderRadius: BorderRadius.circular(10),
            ),
            alignment: Alignment.center,
            child: Icon(icon, size: 18, color: const Color(0xFF4F46E5)),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                    color: context.pText,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  body,
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.4,
                    color: context.pSubText,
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

class _PermissionStatus {
  final String headline;
  final String subline;
  final IconData icon;
  final Color tone;
  final _Cta cta;
  final String? helper;

  _PermissionStatus({
    required this.headline,
    required this.subline,
    required this.icon,
    required this.tone,
    required this.cta,
    required this.helper,
  });
}

class _Cta {
  final String label;
  final IconData icon;
  final bool disabled;
  final Color bgColor;

  _Cta({
    required this.label,
    required this.icon,
    required this.disabled,
    required this.bgColor,
  });
}
