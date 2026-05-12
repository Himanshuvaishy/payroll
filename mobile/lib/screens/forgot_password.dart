import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../api.dart';
import '../i18n.dart';

class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key});
  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen> {
  final _identifier = TextEditingController();
  bool _busy = false;
  String? _err;
  String? _info;

  Future<void> _send() async {
    final v = _identifier.text.trim();
    if (v.isEmpty) {
      setState(() => _err = 'Enter your email or phone.');
      return;
    }
    setState(() {
      _busy = true;
      _err = null;
      _info = null;
    });
    try {
      final body = v.contains('@')
          ? {'email': v}
          : {'phone': _normalizePhone(v)};
      await Api.instance.post('/auth/forgot-password', body: body, auth: false);
      setState(() {
        _info =
            'If an account exists, a reset link / code has been sent. Check your email or SMS.';
      });
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } catch (e) {
      setState(() => _err = 'Could not send. Try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _normalizePhone(String raw) {
    final v = raw.trim().replaceAll(RegExp(r'[\s\-()]'), '');
    if (v.startsWith('+')) return v;
    if (RegExp(r'^[6-9]\d{9}$').hasMatch(v)) return '+91$v';
    if (RegExp(r'^91[6-9]\d{9}$').hasMatch(v)) return '+$v';
    if (RegExp(r'^0[6-9]\d{9}$').hasMatch(v)) return '+91${v.substring(1)}';
    return v;
  }

  @override
  Widget build(BuildContext context) {
    final t = I18n.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(t.tr('Forgot password?'))),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                t.tr(
                    'Enter the email or phone you signed up with. We\'ll send a reset link / code.'),
                style: const TextStyle(fontSize: 13, color: Colors.black54),
              ),
              const SizedBox(height: 16),
              TextField(
                controller: _identifier,
                autofocus: true,
                decoration: InputDecoration(
                  labelText: t.tr('Email or phone'),
                  hintText: 'you@company.com  ·  +91 98XXXXXXXX',
                  border: const OutlineInputBorder(),
                ),
              ),
              if (_err != null) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Colors.red.shade50,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: Colors.red.shade200),
                  ),
                  child: Text(_err!,
                      style: TextStyle(color: Colors.red.shade700, fontSize: 12)),
                ),
              ],
              if (_info != null) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Colors.green.shade50,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: Colors.green.shade200),
                  ),
                  child: Text(_info!,
                      style: TextStyle(
                          color: Colors.green.shade800, fontSize: 12)),
                ),
              ],
              const SizedBox(height: 20),
              FilledButton(
                onPressed: _busy ? null : _send,
                child: Text(_busy ? t.tr('Loading…') : t.tr('Send reset link')),
              ),
              const SizedBox(height: 8),
              TextButton(
                onPressed: () => context.go('/login'),
                child: Text(t.tr('Back to sign in')),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
