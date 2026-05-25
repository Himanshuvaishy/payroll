import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../services/push_notifications.dart';
import '../theme.dart';

/// Dismissible banner shown at the top of the home dashboard when
/// push notifications are off (denied) or not yet asked about. Tap
/// routes to /notification-settings where the user can flip the
/// toggle in one place.
///
/// Renders nothing when:
///   • Notifications are granted (the happy path)
///   • Push is unavailable (Firebase missing — banner would be
///     confusing because the user can't do anything about it
///     without an APK update)
///
/// Re-evaluates whenever PushNotifications changes (e.g. user
/// returned from OS settings and we refreshed the status).
class NotificationPermissionBanner extends StatelessWidget {
  const NotificationPermissionBanner({super.key});

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: PushNotifications.instance,
      builder: (context, _) {
        final perm = PushNotifications.instance.permission;

        // Only show the banner for actionable states. "granted" =
        // we're good; "unavailable" = nothing the user can do
        // without an app update (and the update flow has its own
        // dialog).
        if (perm == NotificationPermission.granted ||
            perm == NotificationPermission.unavailable) {
          return const SizedBox.shrink();
        }

        // notDetermined → indigo (gentle nudge).
        // denied → amber (more attention-grabbing because the user
        // has to leave the app to fix it).
        final isDenied = perm == NotificationPermission.denied;
        final tone =
            isDenied ? const Color(0xFFF59E0B) : const Color(0xFF4F46E5);

        return Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              borderRadius: BorderRadius.circular(12),
              onTap: () => context.push('/notification-settings'),
              child: Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                decoration: BoxDecoration(
                  color: tone.withValues(alpha: 0.10),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: tone.withValues(alpha: 0.35)),
                ),
                child: Row(
                  children: [
                    Container(
                      width: 36,
                      height: 36,
                      decoration: BoxDecoration(
                        color: tone.withValues(alpha: 0.18),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      alignment: Alignment.center,
                      child: Icon(
                        isDenied
                            ? Icons.notifications_off_outlined
                            : Icons.notifications_active_outlined,
                        color: tone,
                        size: 18,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            isDenied
                                ? 'Notifications are off'
                                : 'Turn on notifications',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                              color: context.pText,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            isDenied
                                ? "You won't see shift reminders, leave updates or payslip alerts. Tap to fix in settings."
                                : 'Get a 15-min heads-up before your shift starts. Tap to allow.',
                            style: TextStyle(
                              fontSize: 12,
                              height: 1.35,
                              color: context.pSubText,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 4),
                    Icon(Icons.chevron_right,
                        size: 18, color: context.pSubText),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
