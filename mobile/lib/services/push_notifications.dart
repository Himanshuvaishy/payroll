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

/// Wraps everything we want to do once at app boot for push
/// notifications: initialize Firebase, ask for permission, get the
/// FCM token, post it to the backend, listen for token rotations.
///
/// Designed to fail gracefully. If Firebase isn't configured (e.g.
/// google-services.json missing during local dev), every call is a
/// no-op and the rest of the app behaves identically. Push is an
/// enhancement, never a hard dependency.
class PushNotifications {
  PushNotifications._();
  static final instance = PushNotifications._();

  bool _initialized = false;
  String? _lastTokenSent;

  /// Call once after Auth has loaded and the user is signed in.
  /// Safe to call multiple times — internal flag dedupes.
  Future<void> bootstrap() async {
    if (_initialized) return;

    try {
      await Firebase.initializeApp();
    } catch (e) {
      // No google-services.json wired in yet (dev builds, CI). The
      // entire feature degrades to "nothing happens" — the rest of
      // the app continues to work.
      debugPrint('[push] firebase init skipped: $e');
      _initialized = true;
      return;
    }

    final messaging = FirebaseMessaging.instance;

    // Permission prompt. On Android 13+ this shows the OS dialog;
    // on older Android it's a no-op (notifications are granted by
    // default). On iOS it triggers the standard alert/badge/sound
    // prompt. We do NOT block app startup on the answer — the user
    // can say "Don't allow" and the app still works fine, they just
    // won't get shift pings.
    final settings = await messaging.requestPermission(
      alert: true,
      badge: true,
      sound: true,
    );
    debugPrint('[push] permission: ${settings.authorizationStatus}');

    // Register the background handler. Must happen before any
    // listeners so the OS knows where to wake up to.
    FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);

    // Try to grab the current token. May return null if the device
    // hasn't fully registered yet — onTokenRefresh will fire when
    // it eventually does.
    try {
      final token = await messaging.getToken();
      if (token != null) {
        await _registerToken(token);
      }
    } catch (e) {
      debugPrint('[push] getToken failed: $e');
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
