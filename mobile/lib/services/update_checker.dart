import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Server-advertised manifest of the latest available build, fetched
/// from `https://payroll.amigo.gg/uploads/app/version.json`. Designed
/// to be hand-edited next to the APK on the droplet — the deploy step
/// is "scp the APK and overwrite the JSON next to it".
///
/// Example payload:
/// {
///   "android": {
///     "version": "1.2.0",
///     "build": 5,
///     "apk_url": "https://payroll.amigo.gg/uploads/app/payroll-mobile.apk",
///     "min_supported_build": 2,
///     "force_update": false,
///     "release_notes": "Faster attendance sync, dark mode polish."
///   }
/// }
class RemoteVersion {
  final String version;       // human-readable "1.2.0"
  final int build;            // compared against PackageInfo.buildNumber
  final String apkUrl;        // direct link to the .apk
  final int minSupportedBuild;// builds below this number must update
  final bool forceUpdate;     // hides "Later" button — used for breaking BE changes
  final String? releaseNotes;

  const RemoteVersion({
    required this.version,
    required this.build,
    required this.apkUrl,
    required this.minSupportedBuild,
    required this.forceUpdate,
    this.releaseNotes,
  });

  factory RemoteVersion.fromJson(Map<String, dynamic> raw) {
    // Tolerate either {android: {...}} (preferred) or a flat shape so
    // a typo in version.json doesn't permanently brick update checks
    // for everyone in the field.
    final j = raw['android'] is Map ? raw['android'] as Map : raw;
    return RemoteVersion(
      version: (j['version'] ?? '0.0.0').toString(),
      build: int.tryParse(j['build']?.toString() ?? '0') ?? 0,
      apkUrl: (j['apk_url'] ?? '').toString(),
      minSupportedBuild:
          int.tryParse(j['min_supported_build']?.toString() ?? '0') ?? 0,
      forceUpdate: j['force_update'] == true,
      releaseNotes: j['release_notes']?.toString(),
    );
  }
}

/// Result the UI cares about — either "you're outdated, here's what's
/// new" or null/up-to-date. Severity tells the dialog whether to allow
/// dismissal: forceUpdate hides the Later button entirely.
enum UpdateSeverity {
  /// Server is newer; user should update but can keep using the app.
  recommended,

  /// Build is below `min_supported_build` *or* server flagged
  /// `force_update: true` — the dialog is blocking.
  required_,
}

class UpdateAvailable {
  final String currentVersion;
  final int currentBuild;
  final RemoteVersion remote;
  final UpdateSeverity severity;

  const UpdateAvailable({
    required this.currentVersion,
    required this.currentBuild,
    required this.remote,
    required this.severity,
  });

  bool get isForced => severity == UpdateSeverity.required_;
}

/// One-shot update checker. Designed to be called from HomeShell on
/// startup; results are cached in SharedPreferences so we don't hammer
/// the JSON file every cold start.
class UpdateChecker {
  // The version.json lives alongside the APK in the public uploads
  // dir served by Phoenix. No auth, no /api prefix — just static.
  static const String _manifestUrl =
      'https://payroll.amigo.gg/uploads/app/version.json';

  // Throttle: don't hit the server more than once every 6h unless the
  // user explicitly pulls. 6h means a release shipped in the morning
  // is picked up by the time staff start their evening shift.
  static const Duration _throttle = Duration(hours: 6);

  static const String _lastCheckKey = 'update_check_last_ts';
  // We remember which build the user "Later"-dismissed so the dialog
  // doesn't reappear on every app open until the SERVER ships a new
  // build. Once build advances past dismissed, the prompt returns.
  static const String _dismissedBuildKey = 'update_check_dismissed_build';

  /// Fetch + compare. Returns null when the app is current, the
  /// server is unreachable, or the response is malformed. Throws
  /// nothing — failures are silent on purpose; an offline app should
  /// just work, not nag.
  ///
  /// `force` skips the throttle (used by an explicit "Check for
  /// updates" tap in a future Profile screen). Default flow uses
  /// throttle so a user opening the app 10 times an hour only checks
  /// once.
  static Future<UpdateAvailable?> check({bool force = false}) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final now = DateTime.now().millisecondsSinceEpoch;

      if (!force) {
        final last = prefs.getInt(_lastCheckKey) ?? 0;
        if (now - last < _throttle.inMilliseconds) {
          return null;
        }
      }

      final res = await http
          .get(Uri.parse(_manifestUrl))
          .timeout(const Duration(seconds: 6));

      if (res.statusCode != 200) {
        return null;
      }

      final RemoteVersion remote;
      try {
        remote = RemoteVersion.fromJson(
          jsonDecode(res.body) as Map<String, dynamic>,
        );
      } catch (_) {
        // Malformed manifest — fail quiet. Better to skip than to
        // crash on app boot.
        return null;
      }

      // Save the timestamp regardless of outcome so a malformed
      // manifest doesn't get re-fetched on every startup.
      await prefs.setInt(_lastCheckKey, now);

      final info = await PackageInfo.fromPlatform();
      final currentBuild = int.tryParse(info.buildNumber) ?? 0;

      // No update — server hasn't been bumped, or this is a dev build
      // with a higher local build number than what's published.
      if (remote.build <= currentBuild) return null;

      // Apply the user's "Later" choice — but only if the SERVER
      // hasn't shipped a newer build since the dismissal. Skipping a
      // critical update by force_update=true overrides the dismiss.
      if (!remote.forceUpdate &&
          remote.build <= (prefs.getInt(_dismissedBuildKey) ?? 0)) {
        return null;
      }

      final isBelowMin = currentBuild < remote.minSupportedBuild;
      final severity = (remote.forceUpdate || isBelowMin)
          ? UpdateSeverity.required_
          : UpdateSeverity.recommended;

      return UpdateAvailable(
        currentVersion: info.version,
        currentBuild: currentBuild,
        remote: remote,
        severity: severity,
      );
    } catch (_) {
      // Any error — network, parse, plugin init — is non-fatal.
      return null;
    }
  }

  /// Called by the dialog when the user picks "Later". Stamps the
  /// dismissed build so the prompt won't return until the server
  /// advances past this number.
  static Future<void> dismissUntilNextBuild(int build) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setInt(_dismissedBuildKey, build);
  }
}
