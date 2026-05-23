import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../services/update_checker.dart';
import '../theme.dart';

/// Modal that surfaces an available update. Two flavours:
///
/// • Recommended  → "Update now" + "Later" buttons. Dismissible (tap
///   outside, swipe down) and remembered until the server bumps again.
/// • Required     → "Update now" only. PopScope blocks the back button,
///   isDismissible:false blocks tap-outside. The user has to update
///   (or close the app) to get past it. Used when we ship a build
///   that breaks against new BE schema.
///
/// Tap behaviour: hands the apk_url to the system browser via
/// url_launcher.externalApplication. Android Chrome downloads, then
/// the user taps the download notification to invoke the system
/// PackageInstaller. We do NOT try to download in-app and invoke the
/// installer ourselves — that needs a FileProvider + native plumbing
/// and is brittle across vendor ROMs. Letting Chrome do its job is
/// boring and reliable.
class UpdateAvailableSheet extends StatefulWidget {
  final UpdateAvailable update;
  const UpdateAvailableSheet({super.key, required this.update});

  static Future<void> show(BuildContext context, UpdateAvailable u) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      isDismissible: !u.isForced,
      enableDrag: !u.isForced,
      backgroundColor: Colors.transparent,
      builder: (_) => UpdateAvailableSheet(update: u),
    );
  }

  @override
  State<UpdateAvailableSheet> createState() => _UpdateAvailableSheetState();
}

class _UpdateAvailableSheetState extends State<UpdateAvailableSheet> {
  bool _launching = false;
  String? _launchError;

  Future<void> _launchUpdate() async {
    final url = widget.update.remote.apkUrl;
    if (url.isEmpty) {
      setState(() => _launchError = 'No download URL set on the server.');
      return;
    }

    setState(() {
      _launching = true;
      _launchError = null;
    });

    try {
      final ok = await launchUrl(
        Uri.parse(url),
        // externalApplication makes Android open Chrome (or default
        // browser) to handle the .apk MIME type. Trying to render it
        // inside a webview just fails.
        mode: LaunchMode.externalApplication,
      );
      if (!ok) {
        if (!mounted) return;
        setState(() => _launchError = 'Could not open the downloader.');
      }
      // On success we leave the sheet open — Chrome takes over and the
      // user comes back to the app post-install with the new build,
      // at which point UpdateChecker won't fire again.
    } catch (e) {
      if (!mounted) return;
      setState(() => _launchError = 'Update failed to start: $e');
    } finally {
      if (mounted) setState(() => _launching = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final u = widget.update;
    final r = u.remote;

    final content = SafeArea(
      top: false,
      child: Padding(
        padding: EdgeInsets.only(
          left: 20,
          right: 20,
          top: 20,
          bottom: 20 + MediaQuery.of(context).viewInsets.bottom,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Grab handle — only when dismissible. A required update
            // hides the handle so it doesn't look swipeable.
            if (!u.isForced)
              Center(
                child: Container(
                  width: 36,
                  height: 4,
                  margin: const EdgeInsets.only(bottom: 12),
                  decoration: BoxDecoration(
                    color: context.pBorder,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),

            // Icon + headline. The indigo "sparkle" tile is the same
            // shape as the ₹ tile elsewhere — keeps the visual
            // vocabulary consistent across the app.
            Row(
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    color: const Color(0xFF4F46E5).withValues(alpha: 0.15),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: const Color(0xFF818CF8).withValues(alpha: 0.4),
                    ),
                  ),
                  alignment: Alignment.center,
                  child: const Icon(
                    Icons.system_update_alt,
                    color: Color(0xFF818CF8),
                    size: 22,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        u.isForced
                            ? 'Update required'
                            : 'A new version is available',
                        style: TextStyle(
                          fontSize: 17,
                          fontWeight: FontWeight.w700,
                          color: context.pText,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        'v${r.version}  ·  build ${r.build}',
                        style: TextStyle(
                          fontSize: 12,
                          color: context.pSubText,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),

            const SizedBox(height: 16),

            // Release notes section — only shown if the server sent
            // some. Empty string or null = skip the block entirely so
            // a no-notes release just shows version + buttons.
            if ((r.releaseNotes ?? '').trim().isNotEmpty) ...[
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: context.pBg,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: context.pBorderSoft),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      "What's new",
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        letterSpacing: 0.6,
                        color: context.pMuted,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      r.releaseNotes!.trim(),
                      style: TextStyle(
                        fontSize: 13.5,
                        height: 1.4,
                        color: context.pText,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
            ],

            // Forced-update copy — softens the no-Later-button reality
            // by explaining why. Recommended updates don't need a
            // helper line; their two buttons explain themselves.
            if (u.isForced) ...[
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: const Color(0xFFEF4444).withValues(alpha: 0.10),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(
                    color: const Color(0xFFEF4444).withValues(alpha: 0.4),
                  ),
                ),
                child: Row(
                  children: const [
                    Icon(Icons.info_outline,
                        size: 16, color: Color(0xFFEF4444)),
                    SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'This update is required to keep the app working with the latest backend.',
                        style: TextStyle(
                          fontSize: 12,
                          color: Color(0xFFB91C1C),
                          height: 1.35,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
            ],

            // Error line — shows when launchUrl failed (no browser,
            // user denied, etc.). Lives between the helper text and
            // the buttons so it can't be missed.
            if (_launchError != null) ...[
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: const Color(0xFFEF4444).withValues(alpha: 0.10),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(
                  _launchError!,
                  style: const TextStyle(
                    fontSize: 12,
                    color: Color(0xFFB91C1C),
                  ),
                ),
              ),
              const SizedBox(height: 12),
            ],

            // Primary CTA: Update now. The spinner state replaces the
            // label so the button stays the same width and the user
            // doesn't get a layout shift after tapping.
            SizedBox(
              height: 48,
              child: ElevatedButton.icon(
                onPressed: _launching ? null : _launchUpdate,
                icon: _launching
                    ? const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.download_rounded, size: 18),
                label: Text(
                  _launching ? 'Opening downloader…' : 'Update now',
                  style: const TextStyle(
                      fontSize: 15, fontWeight: FontWeight.w600),
                ),
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF4F46E5),
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(10),
                  ),
                ),
              ),
            ),

            if (!u.isForced) ...[
              const SizedBox(height: 8),
              TextButton(
                onPressed: _launching
                    ? null
                    : () async {
                        // Stamp the dismissed build so the prompt won't
                        // come back until the server advances past it.
                        await UpdateChecker.dismissUntilNextBuild(r.build);
                        if (!context.mounted) return;
                        Navigator.of(context).maybePop();
                      },
                child: Text(
                  'Later',
                  style: TextStyle(color: context.pSubText),
                ),
              ),
            ],

            // Current-version footnote. Tiny, low-contrast — exists for
            // support / debugging ("what version do you have installed?").
            const SizedBox(height: 6),
            Center(
              child: Text(
                'Installed: v${u.currentVersion} (build ${u.currentBuild})',
                style: TextStyle(
                  fontSize: 10.5,
                  color: context.pMuted,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ),
          ],
        ),
      ),
    );

    // PopScope guards the back button for forced updates — without
    // it the user could just tap back to dismiss the modal that's
    // supposed to be unskippable.
    return PopScope(
      canPop: !u.isForced,
      child: Container(
        decoration: BoxDecoration(
          color: context.pCard,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(20)),
        ),
        child: content,
      ),
    );
  }
}
