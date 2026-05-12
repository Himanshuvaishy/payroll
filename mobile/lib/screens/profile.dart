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
  String? _err;
  String? _info;
  final _picker = ImagePicker();

  @override
  void initState() {
    super.initState();
    final me = Auth.instance.me;
    _name = TextEditingController(text: me?.name ?? '');
    _email = TextEditingController(text: me?.email ?? '');
    _phone = TextEditingController(text: me?.phone ?? '');
  }

  Future<void> _saveProfile() async {
    setState(() {
      _busy = true;
      _err = null;
      _info = null;
    });
    try {
      await Api.instance.patch('/me', body: {
        'name': _name.text.trim(),
        'email': _email.text.trim(),
        'phone': normalizeIndianPhone(_phone.text),
      });
      await Auth.instance.refresh();
      setState(() => _info = 'Profile updated.');
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _savePassword() async {
    if (_pw1.text.length < 8) {
      setState(() => _err = 'Password must be at least 8 characters.');
      return;
    }
    if (_pw1.text != _pw2.text) {
      setState(() => _err = "Passwords don't match.");
      return;
    }
    setState(() {
      _busy = true;
      _err = null;
      _info = null;
    });
    try {
      await Api.instance.patch('/me', body: {'password': _pw1.text});
      _pw1.clear();
      _pw2.clear();
      setState(() => _info = 'Password changed.');
    } on ApiException catch (e) {
      setState(() => _err = e.message);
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
    setState(() {
      _uploadingAvatar = true;
      _err = null;
    });
    try {
      await Api.instance.upload(
        '/me/avatar',
        file: File(picked.path),
        fileField: 'avatar',
      );
      await Auth.instance.refresh();
      if (mounted) setState(() => _info = 'Profile picture updated.');
    } on ApiException catch (e) {
      if (mounted) setState(() => _err = e.message);
    } catch (_) {
      if (mounted) setState(() => _err = 'Upload failed.');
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
                  backgroundImage: me.avatarFullUrl != null
                      ? NetworkImage(me.avatarFullUrl!)
                      : null,
                  child: me.avatarFullUrl == null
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
                style: const TextStyle(fontSize: 12, color: kSubText)),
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
                      style: const TextStyle(color: kSubText, fontSize: 12)),
                ],
              ],
            ),
          ],
        ),
      ),
      const SizedBox(height: 20),

      if (_info != null) _banner(_info!, kEmerald),
      if (_err != null) ...[
        const SizedBox(height: 8),
        _banner(_err!, kRose),
      ],

      const SizedBox(height: 12),
      _section(t.tr('Language'), const [LanguageSwitcher()]),

      const SizedBox(height: 12),
      _section(t.tr('Quick links'), [
        _link(Icons.payments_outlined, t.tr('My Pay'), () => Navigator.pop(context)),
        _link(Icons.percent_outlined, t.tr('Tax'), () => context.push('/tax')),
        _link(Icons.gavel_outlined, t.tr('Compliance'),
            () => context.push('/compliance')),
        _link(Icons.folder_outlined, t.tr('Documents'),
            () => context.push('/documents')),
        _link(Icons.notifications_outlined, t.tr('Notifications'),
            () => context.push('/notifications')),
        if (isAdmin)
          _link(Icons.business_outlined, t.tr('Company settings'),
              () => context.push('/admin/company')),
      ]),

      const SizedBox(height: 12),
      _section(t.tr('Personal details'), [
        _field('Full name', _name),
        _field(t.tr('Email'), _email,
            hint: 'Used for password sign-in.',
            type: TextInputType.emailAddress),
        _field('Phone', _phone,
            hint: 'Used for SMS / OTP. India 10-digit auto-prefixed +91.',
            type: TextInputType.phone),
        const SizedBox(height: 6),
        SizedBox(
          width: double.infinity,
          child: ElevatedButton(
            onPressed: _busy ? null : _saveProfile,
            child: Text(_busy ? 'Saving…' : t.tr('Save changes')),
          ),
        ),
      ]),

      const SizedBox(height: 12),
      _section(t.tr('Change password'), [
        _passwordField(t.tr('New password'), _pw1, _pw1Visible,
            () => setState(() => _pw1Visible = !_pw1Visible)),
        _passwordField(t.tr('Confirm password'), _pw2, _pw2Visible,
            () => setState(() => _pw2Visible = !_pw2Visible)),
        const SizedBox(height: 6),
        SizedBox(
          width: double.infinity,
          child: ElevatedButton(
            onPressed: _busy || _pw1.text.isEmpty ? null : _savePassword,
            child: Text(_busy ? 'Saving…' : t.tr('Change password')),
          ),
        ),
      ]),

      const SizedBox(height: 16),
      OutlinedButton.icon(
        icon: const Icon(Icons.logout),
        label: Text(t.tr('Sign out')),
        onPressed: () async {
          await Auth.instance.signOut();
        },
        style: OutlinedButton.styleFrom(
          foregroundColor: kRose,
          side: const BorderSide(color: kBorder),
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

  Widget _section(String title, List<Widget> children) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: kBg,
        border: Border.all(color: kBorder),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title,
            style: const TextStyle(
                color: kText, fontWeight: FontWeight.w600, fontSize: 14)),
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
      trailing: const Icon(Icons.chevron_right, color: kSubText),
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
}
