import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../api.dart';
import '../auth.dart';
import '../helpers.dart';
import '../i18n.dart';
import '../theme.dart';

enum _Step { identify, password, otp, signup }

enum _SignInMethod { phone, email }

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  _Step _step = _Step.identify;
  // Phone-first by default — most staff (kitchen team) don't have an
  // email address, just a phone number. Owners/admins (Shashank) can
  // tap "Sign in with email instead" to swap to the password flow.
  _SignInMethod _signInMethod = _SignInMethod.phone;
  final _email = TextEditingController();
  final _phone = TextEditingController();
  final _identifier = TextEditingController();
  final _password = TextEditingController();
  final _code = TextEditingController();
  final _name = TextEditingController();
  final _company = TextEditingController();
  bool _busy = false;
  bool _passwordVisible = false;
  String? _err;
  String? _info;

  @override
  void initState() {
    super.initState();
    // If the user was kicked here because the backend deactivated
    // their account (admin flipped status from "active" to
    // "terminated"), surface the reason. Otherwise the screen looks
    // like a generic session timeout and the user has no idea why
    // they were signed out. Added 2026-06-04.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final reason = Auth.instance.consumeSignoutReason();
      if (reason != null && mounted) {
        setState(() => _err = reason);
      }
    });
  }

  @override
  void dispose() {
    _email.dispose();
    _phone.dispose();
    _identifier.dispose();
    _password.dispose();
    _code.dispose();
    _name.dispose();
    _company.dispose();
    super.dispose();
  }

  Future<void> _onContinue() async {
    final emailTrim = _email.text.trim();
    final phoneTrim = _phone.text.trim();

    if (emailTrim.isEmpty && phoneTrim.isEmpty) {
      setState(() => _err = 'Enter either your email or phone number.');
      return;
    }

    setState(() {
      _err = null;
      _info = null;
    });

    // Email takes priority when both are filled — password flow is faster.
    if (emailTrim.isNotEmpty) {
      if (!emailTrim.contains('@')) {
        setState(() => _err = "That doesn't look like a valid email address.");
        return;
      }
      _identifier.text = emailTrim;
      setState(() => _step = _Step.password);
      return;
    }

    // Phone path — auto-prefix +91 for bare Indian mobiles.
    final phone = normalizeIndianPhone(phoneTrim);
    _identifier.text = phone;
    setState(() => _busy = true);
    try {
      await Api.instance.post('/auth/otp/request', body: {'phone': phone}, auth: false);
      setState(() {
        _info = 'Code sent via SMS. Expires in 5 minutes.';
        _step = _Step.otp;
      });
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } finally {
      setState(() => _busy = false);
    }
  }

  Future<void> _onPassword() async {
    setState(() {
      _busy = true;
      _err = null;
    });
    try {
      final identifier = isEmail(_identifier.text.trim())
          ? _identifier.text.trim()
          : normalizeIndianPhone(_identifier.text);
      final res = await Api.instance.post('/auth/login',
          body: {'identifier': identifier, 'password': _password.text}, auth: false);
      await _completeLogin(res);
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } finally {
      setState(() => _busy = false);
    }
  }

  Future<void> _onCode() async {
    setState(() {
      _busy = true;
      _err = null;
    });
    try {
      final phone = normalizeIndianPhone(_identifier.text);
      final res = await Api.instance.post('/auth/otp/verify',
          body: {'phone': phone, 'code': _code.text.trim()}, auth: false);
      final m = res as Map<String, dynamic>;
      if (m['needs_signup'] == true) {
        setState(() {
          _info = "Phone verified! Just two more details and you're in.";
          _step = _Step.signup;
        });
        return;
      }
      await _completeLogin(m);
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } finally {
      setState(() => _busy = false);
    }
  }

  Future<void> _onSignup() async {
    if (_name.text.trim().isEmpty || _company.text.trim().isEmpty) {
      setState(() => _err = 'Both name and company are required.');
      return;
    }
    setState(() {
      _busy = true;
      _err = null;
    });
    try {
      final phone = normalizeIndianPhone(_identifier.text);
      final res = await Api.instance.post('/auth/otp/verify', body: {
        'phone': phone,
        'code': _code.text.trim(),
        'name': _name.text.trim(),
        'company_name': _company.text.trim(),
      }, auth: false);
      await _completeLogin(res);
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } finally {
      setState(() => _busy = false);
    }
  }

  Future<void> _completeLogin(dynamic res) async {
    final m = res as Map<String, dynamic>;
    final token = m['token'] as String;
    await Api.instance.setToken(token);
    final memberships = m['memberships'] as List? ?? const [];
    if (memberships.isNotEmpty) {
      final c = (memberships.first as Map<String, dynamic>)['company'] as Map<String, dynamic>;
      await Api.instance.setCompanySlug(c['slug'] as String);
    }
    await Auth.instance.bootstrap();
    if (mounted) context.go('/');
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      // Transparent app bar that ONLY hosts the theme toggle — keeps
      // the hero visible underneath but still lets the user flip
      // between light and dark before signing in.
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        toolbarHeight: 44,
        actions: [
          AnimatedBuilder(
            animation: ThemeNotifier.instance,
            builder: (ctx, _) {
              final mode = ThemeNotifier.instance.mode;
              final isDark = Theme.of(ctx).brightness == Brightness.dark;
              return IconButton(
                tooltip: 'Theme: ${mode.name}',
                icon: Stack(clipBehavior: Clip.none, children: [
                  Icon(isDark
                      ? Icons.dark_mode_outlined
                      : Icons.light_mode_outlined),
                  if (mode == ThemeMode.system)
                    Positioned(
                      right: -4,
                      bottom: -4,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 3, vertical: 1),
                        decoration: BoxDecoration(
                          color: ctx.pBorder,
                          borderRadius: BorderRadius.circular(3),
                        ),
                        child: Text('A',
                            style: TextStyle(
                                fontSize: 8,
                                fontWeight: FontWeight.w700,
                                color: ctx.pText)),
                      ),
                    ),
                ]),
                onPressed: () => ThemeNotifier.instance.toggle(),
              );
            },
          ),
        ],
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 24, 20, 32),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Hero
              Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  gradient: const LinearGradient(
                    colors: [Color(0xFF312E81), Color(0xFF0F172A)],
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                  ),
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Container(
                          width: 40,
                          height: 40,
                          decoration: BoxDecoration(
                            color: kIndigo.withValues(alpha: 0.2),
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: const Center(
                            child: Text('₹',
                                style: TextStyle(
                                    fontWeight: FontWeight.bold,
                                    color: kIndigoSoft,
                                    fontSize: 20)),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text("Amigo's PayRoll",
                              style: TextStyle(
                                  color: context.pText,
                                  fontWeight: FontWeight.w600,
                                  fontSize: 18)),
                        ),
                        // Language picker — visible on the main / login page
                        // so users can switch BEFORE signing in, exactly like
                        // the web app's top-right dropdown.
                        const _LangDropdown(),
                      ],
                    ),
                    const SizedBox(height: 16),
                    Container(
                      padding:
                          const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                      decoration: BoxDecoration(
                        border: Border.all(
                            color: kIndigoSoft.withValues(alpha: 0.3)),
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: const Text('✦ BUILT FOR INDIAN PAYROLL',
                          style: TextStyle(
                              color: kIndigoSoft,
                              fontSize: 10,
                              letterSpacing: 1.2)),
                    ),
                    const SizedBox(height: 12),
                    Text("Amigo's PayRoll",
                        style: TextStyle(
                            color: context.pText,
                            fontSize: 28,
                            fontWeight: FontWeight.w700)),
                    const SizedBox(height: 4),
                    Text(
                        'Payroll, attendance & leave — made simple.',
                        style: TextStyle(color: context.pSubText, fontSize: 13)),
                  ],
                ),
              ),
              const SizedBox(height: 24),

              if (_step == _Step.identify) _identifyStep(),
              if (_step == _Step.password) _passwordStep(),
              if (_step == _Step.otp) _otpStep(),
              if (_step == _Step.signup) _signupStep(),

              if (_info != null && _err == null) ...[
                const SizedBox(height: 12),
                _banner(_info!, kEmerald),
              ],
              if (_err != null) ...[
                const SizedBox(height: 12),
                _banner(_err!, kRose),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _identifyStep() {
    final t = I18n.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(t.tr('Welcome back'),
            style:
                TextStyle(fontSize: 24, fontWeight: FontWeight.w700, color: context.pText)),
        const SizedBox(height: 6),
        Text(
            t.tr(
                'Sign in to mark your attendance, apply for leave, and check your salary.'),
            style: TextStyle(color: context.pSubText, fontSize: 13)),
        const SizedBox(height: 18),

        // Phone-first layout (default). Email field is hidden behind a
        // "Sign in with email instead" link below — most kitchen staff
        // don't have email and shouldn't see that input at all.
        if (_signInMethod == _SignInMethod.phone) ...[
          Text('📱  ${t.tr('Mobile number')}',
              style: TextStyle(
                  fontSize: 12,
                  color: context.pSubText,
                  fontWeight: FontWeight.w600)),
          const SizedBox(height: 6),
          TextField(
            // Unique key so Flutter rebuilds the input from scratch
            // when we toggle to/from email mode — otherwise the
            // underlying widget is reused and the on-screen keyboard
            // sticks on whatever opened first (phone keypad).
            key: const ValueKey('login-phone-input'),
            controller: _phone,
            keyboardType: TextInputType.phone,
            decoration: const InputDecoration(
              hintText: '+91 98XXXXXXXX',
              border: OutlineInputBorder(),
              isDense: true,
            ),
            autofocus: true,
            onChanged: (_) => setState(() => _err = null),
          ),
          const SizedBox(height: 6),
          Text(t.tr("We'll send a 6-digit code via SMS."),
              style: TextStyle(color: context.pMuted, fontSize: 11)),
        ] else ...[
          Text('✉  ${t.tr('Email address')}',
              style: TextStyle(
                  fontSize: 12,
                  color: context.pSubText,
                  fontWeight: FontWeight.w600)),
          const SizedBox(height: 6),
          TextField(
            key: const ValueKey('login-email-input'),
            controller: _email,
            keyboardType: TextInputType.emailAddress,
            textInputAction: TextInputAction.next,
            autocorrect: false,
            enableSuggestions: false,
            decoration: const InputDecoration(
              hintText: 'you@company.com',
              border: OutlineInputBorder(),
              isDense: true,
            ),
            autofocus: true,
            onChanged: (_) => setState(() => _err = null),
          ),
          const SizedBox(height: 6),
          Text(t.tr("We'll ask for your password on the next step."),
              style: TextStyle(color: context.pMuted, fontSize: 11)),
        ],

        const SizedBox(height: 18),
        _bigBtn(_busy ? 'Sending…' : 'Continue →', _busy ? null : _onContinue),

        // Swap link — small, secondary. Lets admin/owner reach the
        // email+password path without cluttering the default phone-only
        // flow that 90% of staff use.
        const SizedBox(height: 10),
        Center(
          child: TextButton(
            onPressed: () {
              // Drop focus from whichever field is active before
              // we swap. Without this, the soft-keyboard stays
              // attached to the old (now-unmounted) TextField and
              // doesn't switch type — kitchen staff swap to email
              // mode and still see the numeric pad.
              FocusManager.instance.primaryFocus?.unfocus();
              setState(() {
                if (_signInMethod == _SignInMethod.phone) {
                  _signInMethod = _SignInMethod.email;
                  _phone.clear();
                } else {
                  _signInMethod = _SignInMethod.phone;
                  _email.clear();
                }
                _err = null;
              });
            },
            child: Text(
              _signInMethod == _SignInMethod.phone
                  ? t.tr('Sign in with email instead')
                  : t.tr('Use mobile number instead'),
              style: const TextStyle(fontSize: 12, color: kIndigo),
            ),
          ),
        ),
      ],
    );
  }

  Widget _passwordStep() {
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('Signing in as ${_identifier.text}',
          style: TextStyle(color: context.pSubText, fontSize: 13)),
      const SizedBox(height: 12),
      TextField(
        controller: _password,
        obscureText: !_passwordVisible,
        decoration: InputDecoration(
          labelText: 'Password',
          suffixIcon: IconButton(
            icon: Icon(_passwordVisible
                ? Icons.visibility_off_outlined
                : Icons.visibility_outlined),
            onPressed: () =>
                setState(() => _passwordVisible = !_passwordVisible),
            tooltip: _passwordVisible ? 'Hide password' : 'Show password',
          ),
        ),
        autofocus: true,
      ),
      const SizedBox(height: 6),
      Align(
        alignment: Alignment.centerRight,
        child: TextButton(
          onPressed: () => context.push('/forgot-password'),
          child: const Text('Forgot password?'),
        ),
      ),
      const SizedBox(height: 8),
      _bigBtn(_busy ? 'Signing in…' : 'Sign in', _busy ? null : _onPassword),
      const SizedBox(height: 8),
      _linkBtn('Use a different email/phone', () => setState(() => _step = _Step.identify)),
    ]);
  }

  Widget _otpStep() {
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('Code sent to ${_identifier.text}',
          style: TextStyle(color: context.pSubText, fontSize: 13)),
      const SizedBox(height: 12),
      TextField(
        controller: _code,
        keyboardType: TextInputType.number,
        decoration: const InputDecoration(labelText: '6-digit code', hintText: '••••••'),
        autofocus: true,
        maxLength: 6,
        textAlign: TextAlign.center,
        style: TextStyle(fontSize: 24, letterSpacing: 8, color: context.pText),
      ),
      const SizedBox(height: 8),
      _bigBtn(_busy ? 'Verifying…' : 'Verify & sign in',
          _busy ? null : _onCode),
      const SizedBox(height: 8),
      _linkBtn('Use a different phone', () => setState(() => _step = _Step.identify)),
    ]);
  }

  Widget _signupStep() {
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('Phone ${_identifier.text} verified ✓ — tell us who you are.',
          style: TextStyle(color: context.pSubText, fontSize: 13)),
      const SizedBox(height: 12),
      TextField(
        controller: _name,
        decoration: const InputDecoration(labelText: 'Your name', hintText: 'Priya Sharma'),
        autofocus: true,
      ),
      const SizedBox(height: 12),
      TextField(
        controller: _company,
        decoration: const InputDecoration(
          labelText: 'Company name',
          hintText: 'The Salad House',
        ),
      ),
      const SizedBox(height: 6),
      Text(
          "You'll be the Owner. Add employees from the dashboard.",
          style: TextStyle(color: context.pMuted, fontSize: 11)),
      const SizedBox(height: 16),
      _bigBtn(_busy ? 'Creating account…' : 'Create account & sign in',
          _busy ? null : _onSignup),
    ]);
  }

  Widget _bigBtn(String label, VoidCallback? onPressed) {
    return SizedBox(
      width: double.infinity,
      child: ElevatedButton(onPressed: onPressed, child: Text(label)),
    );
  }

  Widget _linkBtn(String label, VoidCallback onPressed) {
    return Center(
      child: TextButton(
        onPressed: onPressed,
        child: Text(label, style: const TextStyle(color: kIndigoSoft)),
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

/// Compact language dropdown shown in the top-right of the login screen.
/// Mirrors the web's `<select>` so a user can pick their preferred language
/// BEFORE signing in and the entire app follows that choice afterwards.
class _LangDropdown extends StatelessWidget {
  const _LangDropdown();

  @override
  Widget build(BuildContext context) {
    final current = I18n.of(context).lang;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        border: Border.all(color: context.pBorder),
        borderRadius: BorderRadius.circular(8),
        color: context.pCard,
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<Lang>(
          value: current,
          isDense: true,
          icon: const Icon(Icons.arrow_drop_down, size: 18),
          style: TextStyle(fontSize: 12, color: context.pText),
          // The picker labels themselves stay in each language's native
          // script regardless of the current language — so the user always
          // recognises their option.
          items: Lang.values
              .map((l) => DropdownMenuItem(
                    value: l,
                    child: Text(l.native),
                  ))
              .toList(),
          onChanged: (l) {
            if (l != null) I18n.instance.setLang(l);
          },
        ),
      ),
    );
  }
}
