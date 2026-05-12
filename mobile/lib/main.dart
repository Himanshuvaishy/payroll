import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import 'auth.dart';
import 'i18n.dart';
import 'screens/compliance.dart';
import 'screens/documents.dart';
import 'screens/forgot_password.dart';
import 'screens/home_shell.dart';
import 'screens/login.dart';
import 'screens/notifications.dart';
import 'screens/tax.dart';
import 'screens/admin/admin_company.dart';
import 'theme.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Auth.instance.bootstrap();
  await I18n.instance.load();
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
            return null;
          },
          routes: [
            GoRoute(path: '/login', builder: (_, __) => const LoginScreen()),
            GoRoute(
              path: '/forgot-password',
              builder: (_, __) => const ForgotPasswordScreen(),
            ),
            GoRoute(path: '/', builder: (_, __) => const HomeShell()),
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
              path: '/admin/company',
              builder: (_, __) => const AdminCompanyScreen(),
            ),
          ],
        );

        return I18nScope(
          child: MaterialApp.router(
            title: "Amigo's PayRoll",
            theme: buildTheme(),
            debugShowCheckedModeBanner: false,
            routerConfig: router,
          ),
        );
      },
    );
  }
}
