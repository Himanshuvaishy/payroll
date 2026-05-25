import 'dart:io';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';

import '../api.dart';
import '../auth.dart';
import '../helpers.dart';
import '../i18n.dart';
import '../theme.dart';

class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});
  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  late final TextEditingController _name;
  late final TextEditingController _email;
  late final TextEditingController _phone;
  final _pw1 = TextEditingController();
  final _pw2 = TextEditingController();
  bool _pw1Visible = false;
  bool _pw2Visible = false;
  bool _busy = false;
  bool _uploadingAvatar = false;
  // Per-section toast state. Previously a single (_info, _err) pair
  // was shown as a banner above ALL sections, far away from whichever
  // form the user actually submitted. Divya asked for the feedback to
  // appear right where the change was made, so we split it into three
  // independent (info, err) pairs:
  //   _avatar… → next to the avatar in the header
  //   _profile…→ next to the Save button in "Your details"
  //   _password→ next to the Save password button
  String? _avatarErr;
  String? _profileInfo;
  String? _profileErr;
  String? _passwordInfo;
  String? _passwordErr;
  final _picker = ImagePicker();
  // Local file preview shown the instant the user picks a photo and
  // through the upload. Without this, NetworkImage caches the OLD
  // server URL and the avatar appears to "stay the same" / disappear
  // until the cache eventually evicts. Cleared on success or failure.
  File? _avatarPreview;
  // Cache-buster appended to NetworkImage url after a successful upload
  // so Flutter actually re-downloads the new avatar.
  int _avatarVersion = 0;

  // Employee record for the signed-in user — used to render the
  // read-only Emergency contact + Probation status cards. Pulled
  // from /employees/me; null for owners (no employee row exists).
  Map<String, dynamic>? _myEmployee;

  @override
  void initState() {
    super.initState();
    final me = Auth.instance.me;
    _name = TextEditingController(text: me?.name ?? '');
    _email = TextEditingController(text: me?.email ?? '');
    _phone = TextEditingController(text: me?.phone ?? '');
    _loadMyEmployee();
  }

  Future<void> _loadMyEmployee() async {
    try {
      final r = await Api.instance.get('/employees/me');
      if (mounted) {
        setState(() {
          _myEmployee = (r is Map ? r['data'] : null) as Map<String, dynamic>?;
        });
      }
    } catch (_) {
      // Non-critical — owner accounts have no employee row, leave null.
    }
  }

  Future<void> _saveProfile() async {
    setState(() {
      _busy = true;
      _profileErr = null;
      _profileInfo = null;
    });
    try {
      await Api.instance.patch('/me', body: {
        'name': _name.text.trim(),
        'email': _email.text.trim(),
        'phone': normalizeIndianPhone(_phone.text),
      });
      await Auth.instance.refresh();
      setState(() => _profileInfo = 'Saved.');
    } on ApiException catch (e) {
      setState(() => _profileErr = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _savePassword() async {
    if (_pw1.text.length < 8) {
      setState(() => _passwordErr = 'Password must be 8 letters or more.');
      return;
    }
    if (_pw1.text != _pw2.text) {
      setState(() => _passwordErr = 'Both passwords are different.');
      return;
    }
    setState(() {
      _busy = true;
      _passwordErr = null;
      _passwordInfo = null;
    });
    try {
      await Api.instance.patch('/me', body: {'password': _pw1.text});
      _pw1.clear();
      _pw2.clear();
      setState(() => _passwordInfo = 'New password saved.');
    } on ApiException catch (e) {
      setState(() => _passwordErr = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _changeAvatar() async {
    final picked = await _picker.pickImage(
      source: ImageSource.gallery,
      maxWidth: 1024,
      imageQuality: 85,
    );
    if (picked == null) return;
    final localFile = File(picked.path);
    // Show the new image immediately so the user knows their pick was
    // accepted. This was the bug: previously the UI seemed to "snap
    // back" because NetworkImage held the old URL in cache.
    setState(() {
      _avatarPreview = localFile;
      _uploadingAvatar = true;
      _avatarErr = null;
    });
    try {
      await Api.instance.upload(
        '/me/avatar',
        file: localFile,
        fileField: 'avatar',
      );
      // Bust Flutter's image cache so the next NetworkImage call hits
      // the server again instead of returning the previous avatar.
      PaintingBinding.instance.imageCache.clear();
      PaintingBinding.instance.imageCache.clearLiveImages();
      await Auth.instance.refresh();
      if (mounted) {
        setState(() {
          _avatarVersion++;
          _avatarPreview = null;
        });
      }
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          _avatarErr = e.message;
          _avatarPreview = null;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _avatarErr = 'Upload failed. Please try again.';
          _avatarPreview = null;
        });
      }
    } finally {
      if (mounted) setState(() => _uploadingAvatar = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = Auth.instance.me;
    final t = I18n.of(context);
    if (me == null) return const SizedBox.shrink();

    final isAdmin = me.isAdmin;

    return ListView(padding: const EdgeInsets.all(16), children: [
      // Avatar + name header
      Center(
        child: Column(
          children: [
            Stack(
              children: [
                CircleAvatar(
                  radius: 48,
                  backgroundColor: kIndigo.withValues(alpha: 0.15),
                  // Priority: live local preview (just picked, mid-upload)
                  // → server URL with cache-buster → initials fallback.
                  backgroundImage: _avatarPreview != null
                      ? FileImage(_avatarPreview!) as ImageProvider
                      : me.avatarFullUrl != null
                          ? NetworkImage(_bustedAvatarUrl(me.avatarFullUrl!))
                          : null,
                  child: _avatarPreview == null && me.avatarFullUrl == null
                      ? Text(
                          _initials(me.name),
                          style: const TextStyle(
                              fontSize: 28,
                              fontWeight: FontWeight.w700,
                              color: kIndigoSoft),
                        )
                      : null,
                ),
                Positioned(
                  bottom: 0,
                  right: 0,
                  child: Material(
                    color: kIndigo,
                    shape: const CircleBorder(),
                    elevation: 2,
                    child: InkWell(
                      customBorder: const CircleBorder(),
                      onTap: _uploadingAvatar ? null : _changeAvatar,
                      child: Padding(
                        padding: const EdgeInsets.all(8),
                        child: Icon(
                          _uploadingAvatar
                              ? Icons.hourglass_empty
                              : Icons.edit,
                          size: 14,
                          color: Colors.white,
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Text(me.name,
                style:
                    const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            const SizedBox(height: 2),
            Text(me.email ?? me.phone ?? '',
                style: TextStyle(fontSize: 12, color: context.pSubText)),
            const SizedBox(height: 4),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: kIndigo.withValues(alpha: 0.15),
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(me.role?.toUpperCase() ?? '—',
                      style: const TextStyle(
                          color: kIndigoSoft,
                          fontSize: 10,
                          letterSpacing: 1.1)),
                ),
                if (me.companyName != null) ...[
                  const SizedBox(width: 8),
                  Text('· ${me.companyName}',
                      style: TextStyle(color: context.pSubText, fontSize: 12)),
                ],
              ],
            ),
          ],
        ),
      ),
      // Avatar-specific error banner — only shown when an upload
      // failed. Success is communicated by the avatar visibly changing,
      // no text needed.
      if (_avatarErr != null) ...[
        const SizedBox(height: 12),
        _banner(_avatarErr!, kRose),
      ],

      const SizedBox(height: 12),
      _section(t.tr('Language'), const [LanguageSwitcher()]),

      const SizedBox(height: 12),
      _section(t.tr('Quick links'), [
        // Notifications inbox (history of what the app has pinged
        // you about), notification SETTINGS (OS-level permission
        // toggle for receiving pushes — separate row so the user
        // can find it without scrolling through messages first),
        // Documents (PAN / Aadhaar uploads).
        _link(Icons.notifications_outlined, t.tr('Notifications'),
            () => context.push('/notifications')),
        _link(Icons.notifications_active_outlined,
            t.tr('Notification settings'),
            () => context.push('/notification-settings')),
        _link(Icons.folder_outlined, t.tr('Documents'),
            () => context.push('/documents')),
        if (isAdmin)
          _link(Icons.business_outlined, t.tr('Company settings'),
              () => context.push('/admin/company')),
      ]),

      const SizedBox(height: 12),
      _section(t.tr('Your details'), [
        _field(t.tr('Your name'), _name),
        _field(t.tr('Email'), _email,
            hint: 'For password sign-in.',
            type: TextInputType.emailAddress),
        _field(t.tr('Phone'), _phone,
            hint: 'For OTP sign-in. 10-digit India number.',
            type: TextInputType.phone),
        const SizedBox(height: 6),
        SizedBox(
          width: double.infinity,
          child: ElevatedButton(
            onPressed: _busy ? null : _saveProfile,
            child: Text(_busy ? 'Saving…' : t.tr('Save')),
          ),
        ),
        // Inline feedback for the Save above. Lives inside this section
        // so the user doesn't have to scroll up to find it.
        if (_profileInfo != null) ...[
          const SizedBox(height: 8),
          _banner(_profileInfo!, kEmerald),
        ],
        if (_profileErr != null) ...[
          const SizedBox(height: 8),
          _banner(_profileErr!, kRose),
        ],
      ]),

      const SizedBox(height: 12),
      _section(t.tr('Change password'), [
        _passwordField(t.tr('New password'), _pw1, _pw1Visible,
            () => setState(() => _pw1Visible = !_pw1Visible)),
        _passwordField(t.tr('Type password again'), _pw2, _pw2Visible,
            () => setState(() => _pw2Visible = !_pw2Visible)),
        const SizedBox(height: 6),
        SizedBox(
          width: double.infinity,
          child: ElevatedButton(
            // Bug fix: was `_pw1.text.isEmpty` which only re-evaluated
            // when the parent rebuilt — typing into the field didn't
            // trigger a rebuild, so the button stayed disabled until
            // the user clicked the eye-icon (which DOES setState). Now
            // the password field has onChanged → setState, so the
            // button enables as soon as a character is typed.
            onPressed: _busy || _pw1.text.isEmpty ? null : _savePassword,
            child: Text(_busy ? 'Saving…' : t.tr('Save password')),
          ),
        ),
        if (_passwordInfo != null) ...[
          const SizedBox(height: 8),
          _banner(_passwordInfo!, kEmerald),
        ],
        if (_passwordErr != null) ...[
          const SizedBox(height: 8),
          _banner(_passwordErr!, kRose),
        ],
      ]),

      // HR-side info — read-only here. Editing stays admin-only via
      // the web /admin/employees/:id page (Divya updates). Wrong
      // number? Message HR.
      if (_myEmployee != null) ...[
        const SizedBox(height: 12),
        _section('Emergency contact', [
          _readOnlyRow('Name', _myEmployee!['emergency_contact_name']?.toString()),
          _readOnlyRow('Phone', _myEmployee!['emergency_contact_phone']?.toString()),
          _readOnlyRow('Relation', _myEmployee!['emergency_contact_relation']?.toString()),
          if (_myEmployee!['emergency_contact_name'] == null &&
              _myEmployee!['emergency_contact_phone'] == null)
            Padding(
              padding: EdgeInsets.only(top: 8),
              child: Text(
                'Not set yet. Ask HR to add your next-of-kin contact.',
                style: TextStyle(color: context.pMuted, fontSize: 12),
              ),
            ),
        ]),

        if (_myEmployee!['probation_end_date'] != null) ...[
          const SizedBox(height: 12),
          _section('Probation status', [
            _probationCard(_myEmployee!['probation_end_date']?.toString() ?? ''),
          ]),
        ],
      ],

      const SizedBox(height: 16),
      OutlinedButton.icon(
        icon: const Icon(Icons.logout),
        label: Text(t.tr('Sign out')),
        onPressed: () async {
          await Auth.instance.signOut();
        },
        style: OutlinedButton.styleFrom(
          foregroundColor: kRose,
          side: BorderSide(color: context.pBorder),
          padding: const EdgeInsets.symmetric(vertical: 14),
        ),
      ),
    ]);
  }

  String _initials(String name) {
    final parts = name.trim().split(RegExp(r'\s+'));
    final letters = parts
        .take(2)
        .map((p) => p.isNotEmpty ? p[0] : '')
        .join();
    return letters.toUpperCase();
  }

  /// Append a ?v=N cache-buster after each successful upload so
  /// NetworkImage refetches from the server. Without this Flutter
  /// returns the previously-cached avatar for the same URL.
  String _bustedAvatarUrl(String url) {
    if (_avatarVersion == 0) return url;
    final sep = url.contains('?') ? '&' : '?';
    return '$url${sep}v=$_avatarVersion';
  }

  Widget _section(String title, List<Widget> children) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: context.pBg,
        border: Border.all(color: context.pBorder),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title,
            style: TextStyle(
                color: context.pText, fontWeight: FontWeight.w600, fontSize: 14)),
        const SizedBox(height: 12),
        ...children,
      ]),
    );
  }

  Widget _link(IconData icon, String label, VoidCallback onTap) {
    return ListTile(
      contentPadding: EdgeInsets.zero,
      dense: true,
      leading: Icon(icon, color: kIndigo),
      title: Text(label),
      trailing: Icon(Icons.chevron_right, color: context.pSubText),
      onTap: onTap,
    );
  }

  Widget _field(String label, TextEditingController ctrl,
      {String? hint, bool obscure = false, TextInputType? type}) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: TextField(
        controller: ctrl,
        obscureText: obscure,
        keyboardType: type,
        decoration: InputDecoration(labelText: label, helperText: hint),
      ),
    );
  }

  Widget _passwordField(String label, TextEditingController ctrl, bool visible,
      VoidCallback onToggle) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: TextField(
        controller: ctrl,
        obscureText: !visible,
        // Trigger a rebuild on every keystroke so the Save password
        // button can react to _pw1.text.isEmpty in real-time. Without
        // this, the button only enabled after some other setState
        // (e.g. clicking the eye icon) had already fired.
        onChanged: (_) => setState(() {}),
        decoration: InputDecoration(
          labelText: label,
          suffixIcon: IconButton(
            icon: Icon(visible ? Icons.visibility_off : Icons.visibility,
                size: 18),
            onPressed: onToggle,
          ),
        ),
      ),
    );
  }

  Widget _banner(String text, Color tone) {
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.1),
        border: Border.all(color: tone.withValues(alpha: 0.4)),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Text(text, style: TextStyle(color: tone, fontSize: 12)),
    );
  }

  // Read-only row for the HR-side info cards (emergency contact +
  // probation). Mirrors the admin profile's _kv styling. Renders "—"
  // for null values so the user sees the gap and can ask HR to fill
  // it in.
  Widget _readOnlyRow(String label, String? value) {
    final v = (value == null || value.isEmpty) ? '—' : value;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
              width: 90,
              child: Text(label.toUpperCase(),
                  style: TextStyle(
                      color: context.pMuted, fontSize: 10, letterSpacing: 1.1))),
          Expanded(
              child: Text(v,
                  style: TextStyle(color: context.pText, fontSize: 14))),
        ],
      ),
    );
  }

  // Probation status sentence — green/amber/rose depending on days
  // remaining. Mirrors the web's ProbationBadge logic so admin and
  // employee never disagree on what the date means.
  Widget _probationCard(String iso) {
    final end = DateTime.tryParse(iso);
    if (end == null) {
      return Text('—', style: TextStyle(color: context.pSubText, fontSize: 13));
    }
    final today = DateTime.now();
    final todayDate = DateTime(today.year, today.month, today.day);
    final endDate = DateTime(end.year, end.month, end.day);
    final days = endDate.difference(todayDate).inDays;

    Color tone;
    String text;
    if (days < 0) {
      tone = kRose;
      text = 'Probation ended on $iso. Confirmation pending from HR.';
    } else if (days == 0) {
      tone = kAmber;
      text = 'Probation ends today. HR will confirm shortly.';
    } else if (days <= 7) {
      tone = kAmber;
      text = 'Probation ends on $iso — $days day${days == 1 ? '' : 's'} remaining.';
    } else {
      tone = kEmerald;
      text = 'Probation ends on $iso — $days days remaining.';
    }
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.1),
        border: Border.all(color: tone.withValues(alpha: 0.3)),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Text(text, style: TextStyle(color: tone, fontSize: 13)),
    );
  }
}
