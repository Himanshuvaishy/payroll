import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../api.dart';

/// Background message handler — runs in an isolated Dart isolate
/// when a push arrives while the app is killed / backgrounded.
/// MUST be a top-level function (not a class method) for Flutter
/// to register it with the Android system. Keep it tiny: anything
/// expensive here delays the OS notification.
@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  // We use Firebase's auto-display of `notification` payloads, so
  // nothing to do here for shift reminders. Left as a hook for
  // future "silent push" use-cases (data-only messages).
  if (kDebugMode) {
    debugPrint('[push:bg] ${message.messageId} data=${message.data}');
  }
}

/// User-facing summary of the OS notification permission state.
/// Mapped from firebase_messaging's AuthorizationStatus so screens
/// can render without importing the plugin.
enum NotificationPermission {
  /// Granted — pushes will arrive normally.
  granted,

  /// User said no. We can't re-prompt; must deep-link to OS settings.
  denied,

  /// Never asked yet. A bootstrap call will trigger the OS prompt.
  notDetermined,

  /// Firebase not initialised (google-services.json missing in dev
  /// builds, or the user disabled notifications at the device level
  /// before our plugin loaded). UI shows "Push not available" copy.
  unavailable,
}

/// Wraps everything we want to do once at app boot for push
/// notifications: initialize Firebase, ask for permission, get the
/// FCM token, post it to the backend, listen for token rotations.
///
/// Designed to fail gracefully. If Firebase isn't configured (e.g.
/// google-services.json missing during local dev), every call is a
/// no-op and the rest of the app behaves identically. Push is an
/// enhancement, never a hard dependency.
class PushNotifications extends ChangeNotifier {
  PushNotifications._();
  static final instance = PushNotifications._();

  bool _initialized = false;
  String? _lastTokenSent;

  /// Reactive permission status. Screens listen to `instance` and
  /// re-render when this changes (e.g. after the user returns from
  /// system settings with notifications now enabled).
  NotificationPermission _permission = NotificationPermission.notDetermined;
  NotificationPermission get permission => _permission;

  /// Whether Firebase initialisation succeeded. If false, every
  /// other property is meaningless — the UI should render the
  /// "Push not available yet" state.
  bool _firebaseReady = false;
  bool get firebaseReady => _firebaseReady;

  /// Re-checks the OS permission. Call this when returning from the
  /// system settings screen so the UI updates instantly.
  Future<void> refreshPermission() async {
    if (!_firebaseReady) return;
    final settings = await FirebaseMessaging.instance.getNotificationSettings();
    _permission = _mapStatus(settings.authorizationStatus);
    notifyListeners();
  }

  /// Trigger the OS permission prompt. If the user already denied
  /// (Android 13+ remembers), this is a no-op and the caller should
  /// route them to OS settings instead.
  Future<NotificationPermission> requestPermission() async {
    if (!_firebaseReady) return NotificationPermission.unavailable;
    final settings = await FirebaseMessaging.instance.requestPermission(
      alert: true,
      badge: true,
      sound: true,
    );
    _permission = _mapStatus(settings.authorizationStatus);
    notifyListeners();

    // If they just granted, try to grab the FCM token immediately so
    // they're registered for pushes in this session (otherwise
    // they'd need to fully relaunch the app).
    if (_permission == NotificationPermission.granted) {
      try {
        final token = await FirebaseMessaging.instance.getToken();
        if (token != null) await _registerToken(token);
      } catch (_) {}
    }

    return _permission;
  }

  static NotificationPermission _mapStatus(AuthorizationStatus s) {
    switch (s) {
      case AuthorizationStatus.authorized:
      case AuthorizationStatus.provisional:
        return NotificationPermission.granted;
      case AuthorizationStatus.denied:
        return NotificationPermission.denied;
      case AuthorizationStatus.notDetermined:
        return NotificationPermission.notDetermined;
    }
  }

  /// Call once after Auth has loaded and the user is signed in.
  /// Safe to call multiple times — internal flag dedupes.
  Future<void> bootstrap() async {
    if (_initialized) return;

    try {
      await Firebase.initializeApp();
      _firebaseReady = true;
    } catch (e) {
      // No google-services.json wired in yet (dev builds, CI). The
      // entire feature degrades to "nothing happens" — the rest of
      // the app continues to work. UI renders "push not available".
      debugPrint('[push] firebase init skipped: $e');
      _initialized = true;
      _firebaseReady = false;
      _permission = NotificationPermission.unavailable;
      notifyListeners();
      return;
    }

    final messaging = FirebaseMessaging.instance;

    // Check the CURRENT status without prompting — pre-Android 13
    // returns authorized immediately, and Android 13+ returns
    // notDetermined until we explicitly ask. We DON'T fire the OS
    // prompt at boot anymore; the NotificationSettings screen owns
    // that interaction so the user sees the "Allow notifications"
    // button + context before the dialog appears.
    final settings = await messaging.getNotificationSettings();
    _permission = _mapStatus(settings.authorizationStatus);
    notifyListeners();
    debugPrint('[push] initial permission: $_permission');

    // Register the background handler. Must happen before any
    // listeners so the OS knows where to wake up to.
    FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);

    // Try to grab the current token if we already have permission.
    // No point asking for a token if the user denied notifications —
    // it'd just sit in the backend unable to deliver.
    if (_permission == NotificationPermission.granted) {
      try {
        final token = await messaging.getToken();
        if (token != null) {
          await _registerToken(token);
        }
      } catch (e) {
        debugPrint('[push] getToken failed: $e');
      }
    }

    // Listen for rotations — Android occasionally re-issues the
    // token (uninstall/reinstall, restore from backup, time-based
    // refresh). We push the new value to the backend so the cron
    // doesn't keep firing into a dead token.
    messaging.onTokenRefresh.listen((token) {
      _registerToken(token);
    });

    // Foreground message stream — shown by the OS only if we ask;
    // by default Android suppresses notifications while the app is
    // open. Phoenix sends `notification` payloads so we don't need
    // to do anything special here; just log for debugging.
    FirebaseMessaging.onMessage.listen((msg) {
      if (kDebugMode) {
        debugPrint('[push:fg] ${msg.notification?.title}: ${msg.notification?.body}');
      }
    });

    _initialized = true;
  }

  /// POST the token to the backend so the shift-reminder cron can
  /// find it. Cached locally so we don't re-send the same token on
  /// every app open (the backend would just upsert anyway, but
  /// less network traffic is nicer for kitchen staff on 2G).
  Future<void> _registerToken(String token) async {
    if (token.isEmpty || token == _lastTokenSent) return;

    try {
      final info = await PackageInfo.fromPlatform();
      await Api.instance.post('/devices/register', body: {
        'fcm_token': token,
        'platform': defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android',
        'app_version': '${info.version}+${info.buildNumber}',
      });
      _lastTokenSent = token;
      debugPrint('[push] token registered (${token.substring(0, 12)}…)');
    } catch (e) {
      debugPrint('[push] token register failed: $e');
      // No retry here — onTokenRefresh + next-bootstrap will pick it up.
    }
  }
}
