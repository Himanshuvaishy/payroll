import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import 'api.dart';
import 'auth.dart';
import 'i18n.dart';
import 'screens/compliance.dart';
import 'screens/documents.dart';
import 'screens/forgot_password.dart';
import 'screens/home_shell.dart';
import 'screens/kiosk_screen.dart';
import 'screens/login.dart';
import 'screens/notification_settings.dart';
import 'screens/notifications.dart';
import 'screens/tax.dart';
import 'screens/admin/admin_company.dart';
import 'theme.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // Global 401 hook: any auth-required request that comes back 401
  // (stale token OR backend has marked this account inactive) forces
  // the live session out. Wired before bootstrap because bootstrap
  // itself can trigger a 401 on /me. Added 2026-06-04 alongside the
  // ex-employee block.
  Api.onUnauthorized = (reason) async {
    await Auth.instance.forceSignOut(reason: reason);
  };

  await Auth.instance.bootstrap();
  await I18n.instance.load();
  await ThemeNotifier.instance.bootstrap();
  runApp(const PayrollApp());
}

class PayrollApp extends StatelessWidget {
  const PayrollApp({super.key});

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: Auth.instance,
      builder: (_, __) {
        final router = GoRouter(
          refreshListenable: Auth.instance,
          initialLocation: '/',
          redirect: (ctx, state) {
            if (Auth.instance.loading) return null;
            final loggedIn = Auth.instance.signedIn;
            final loggingIn = state.matchedLocation == '/login' ||
                state.matchedLocation == '/forgot-password';
            if (!loggedIn && !loggingIn) return '/login';
            if (loggedIn && loggingIn) return '/';
            // Kiosk routing — when the signed-in user is a "kiosk
            // device" (shared phone left at an entrance), force them
            // onto the dedicated KioskScreen. Mirrors the web's
            // (app)/layout.tsx redirect rule. Conversely, if a
            // non-kiosk user somehow lands on /kiosk-mode, send them
            // home — kiosk routes are not available to regular
            // employees / admins.
            if (loggedIn) {
              final isKiosk = Auth.instance.me?.kioskMode == true;
              final onKiosk = state.matchedLocation == '/kiosk-mode';
              if (isKiosk && !onKiosk) return '/kiosk-mode';
              if (!isKiosk && onKiosk) return '/';
            }
            return null;
          },
          routes: [
            GoRoute(path: '/login', builder: (_, __) => const LoginScreen()),
            GoRoute(
              path: '/forgot-password',
              builder: (_, __) => const ForgotPasswordScreen(),
            ),
            GoRoute(path: '/', builder: (_, __) => const HomeShell()),
            GoRoute(
              path: '/kiosk-mode',
              builder: (_, __) => const KioskScreen(),
            ),
            GoRoute(path: '/tax', builder: (_, __) => const TaxScreen()),
            GoRoute(
              path: '/compliance',
              builder: (_, __) => const ComplianceScreen(),
            ),
            GoRoute(
              path: '/documents',
              builder: (_, __) => const DocumentsScreen(),
            ),
            GoRoute(
              path: '/notifications',
              builder: (_, __) => const NotificationsScreen(),
            ),
            GoRoute(
              path: '/notification-settings',
              builder: (_, __) => const NotificationSettingsScreen(),
            ),
            GoRoute(
              path: '/admin/company',
              builder: (_, __) => const AdminCompanyScreen(),
            ),
          ],
        );

        // Wrap in AnimatedBuilder against ThemeNotifier so toggling
        // light/dark/system rebuilds MaterialApp with the new themeMode
        // without us having to plumb a ChangeNotifierProvider package.
        return AnimatedBuilder(
          animation: ThemeNotifier.instance,
          builder: (_, __) => I18nScope(
            child: MaterialApp.router(
              title: "Amigo's PayRoll",
              theme: buildTheme(),
              darkTheme: buildDarkTheme(),
              themeMode: ThemeNotifier.instance.mode,
              debugShowCheckedModeBanner: false,
              routerConfig: router,
            ),
          ),
        );
      },
    );
  }
}
