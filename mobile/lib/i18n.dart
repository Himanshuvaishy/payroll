// Lightweight i18n for the Payroll mobile app.
//
// Mirrors the web's pattern: a small static dictionary of well-known UI
// keys (English / Hindi / Bengali), plus a remote auto-translate fallback
// for any string not in the dict — backed by the same `/api/v1/translate`
// endpoint the web uses (which caches in the DB so each unique string
// only costs one Gemini call across the whole platform).
//
// Usage:
//   final t = I18n.of(context);
//   Text(t.tr('Sign in'))
//
// To switch language anywhere:
//   I18n.instance.setLang(Lang.bn);
//
// `I18nScope` wraps MaterialApp and rebuilds on language change so every
// `t.tr(...)` call returns the freshly translated string.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';

enum Lang { en, hi, bn }

extension LangX on Lang {
  String get code => switch (this) {
        Lang.en => 'en',
        Lang.hi => 'hi',
        Lang.bn => 'bn',
      };

  /// Native name — shown in the language picker so it's always recognisable
  /// regardless of which language is currently active.
  String get native => switch (this) {
        Lang.en => 'English',
        Lang.hi => 'हिन्दी',
        Lang.bn => 'বাংলা',
      };

  static Lang fromCode(String? c) => switch (c) {
        'hi' => Lang.hi,
        'bn' => Lang.bn,
        _ => Lang.en,
      };
}

const String _kLangPref = 'amigo_pay_lang';

class I18n extends ChangeNotifier {
  I18n._();
  static final I18n instance = I18n._();

  Lang _lang = Lang.en;
  Lang get lang => _lang;

  // Per-language cache of dynamic translations fetched from the server.
  final Map<Lang, Map<String, String>> _cache = {
    Lang.en: {},
    Lang.hi: {},
    Lang.bn: {},
  };

  // In-flight translation requests so we don't hammer the API while a
  // batch is already queued for the same lang.
  final Set<String> _pending = {};

  Future<void> load() async {
    final p = await SharedPreferences.getInstance();
    _lang = LangX.fromCode(p.getString(_kLangPref));
    notifyListeners();
  }

  Future<void> setLang(Lang l) async {
    if (l == _lang) return;
    _lang = l;
    final p = await SharedPreferences.getInstance();
    await p.setString(_kLangPref, l.code);
    notifyListeners();
  }

  /// Synchronous translate — returns the static-dict entry if present,
  /// else the cached dynamic translation, else the original English.
  ///
  /// Note (2026-05-28): the Gemini-backed auto-translate fallback was
  /// **disabled** after Play Store rejected the app for "broken
  /// functionality / incorrect placeholder content" — the reviewer saw
  /// garbled strings (e.g. "Acquaintance failed [504]") that came from
  /// the auto-translate returning bad output for strings outside the
  /// static dict. Until we can validate the Gemini output quality, any
  /// string not in `_staticDict` falls back to English. Indian-English
  /// users understand the fallback fine, and the language switcher still
  /// works for the curated static-dict strings (Sign in, Save, etc.).
  String tr(String key) {
    if (_lang == Lang.en) return key;
    final dict = _staticDict[_lang];
    final fromStatic = dict?[key];
    if (fromStatic != null) return fromStatic;
    final fromCache = _cache[_lang]?[key];
    if (fromCache != null) return fromCache;

    // Auto-translate disabled — see comment above. Fall through to
    // English so we never render an untrusted translation again.
    return key;
  }

  void _scheduleFetch(String key) {
    final pendingKey = '${_lang.code}::$key';
    if (_pending.contains(pendingKey)) return;
    _pending.add(pendingKey);

    // Coalesce — wait 250ms so multiple tr() calls in one frame all
    // batch into a single /translate request.
    Timer(const Duration(milliseconds: 250), () async {
      final batch = _pending
          .where((p) => p.startsWith('${_lang.code}::'))
          .map((p) => p.substring(_lang.code.length + 2))
          .toList();
      if (batch.isEmpty) return;
      for (final p in batch) {
        _pending.remove('${_lang.code}::$p');
      }
      try {
        final lang = _lang;
        final r = await Api.instance.post(
          '/translate',
          body: {'texts': batch, 'target': lang.code},
          auth: false,
        );
        if (r is Map && r['translations'] is Map) {
          final translations = (r['translations'] as Map).cast<String, dynamic>();
          // Only cache real translations; identity (failed) pairs stay
          // out so they get retried next time.
          final hasError = r['error'] != null;
          translations.forEach((k, v) {
            final t = v?.toString() ?? '';
            if (t.isEmpty) return;
            if (hasError && t == k) return;
            _cache[lang]![k] = t;
          });
          notifyListeners();
        }
      } catch (_) {
        // Silent — failed translations keep showing English, which is fine.
      }
    });
  }

  // ----- Static UI strings (button labels, headings, nav, etc.) -----
  // Anything not in here falls through to the Gemini-backed auto-translate.

  static const Map<Lang, Map<String, String>> _staticDict = {
    Lang.hi: {
      // Auth
      'Sign in': 'साइन इन',
      'Sign out': 'साइन आउट',
      'Sign up': 'साइन अप',
      'Continue': 'आगे बढ़ें',
      'Email or phone': 'ईमेल या फ़ोन',
      'Email': 'ईमेल',
      'Mobile number': 'मोबाइल नंबर',
      'Password': 'पासवर्ड',
      'Forgot password?': 'पासवर्ड भूल गए?',
      'Welcome back': 'वापस स्वागत है',
      '6-digit code': '6-अंकों का कोड',
      'Verify & sign in': 'जाँचें और साइन इन करें',
      'Resend code': 'कोड दोबारा भेजें',

      // Nav
      'Home': 'होम',
      'Dashboard': 'डैशबोर्ड',
      'Attendance': 'हाज़िरी',
      'Daily': 'दैनिक',
      'Employees': 'कर्मचारी',
      'Claims': 'दावे',
      'Pay Runs': 'पे रन',
      'My Pay': 'मेरा वेतन',
      'Profile': 'प्रोफ़ाइल',
      'Documents': 'दस्तावेज़',
      'Tax': 'टैक्स',
      'Compliance': 'अनुपालन',
      'Notifications': 'सूचनाएँ',
      'Settings': 'सेटिंग्स',
      'Language': 'भाषा',

      // Common actions
      'Save': 'सहेजें',
      'Cancel': 'रद्द करें',
      'Edit': 'संपादित करें',
      'Delete': 'हटाएँ',
      'Remove': 'हटाएँ',
      'View': 'देखें',
      'Add': 'जोड़ें',
      'Apply': 'आवेदन करें',
      'Submit': 'भेजें',
      'Approve': 'स्वीकार करें',
      'Reject': 'अस्वीकार करें',
      'Upload': 'अपलोड करें',
      'Download': 'डाउनलोड करें',
      'Loading…': 'लोड हो रहा है…',
      'Try again': 'दोबारा कोशिश करें',
      'Today': 'आज',
      'Yesterday': 'कल',
      'Search': 'खोजें',
      'No data yet.': 'अभी कोई डेटा नहीं।',

      // Attendance
      'Check in': 'चेक-इन',
      'Check out': 'चेक-आउट',
      'Checked in at': 'चेक-इन',
      'Present': 'उपस्थित',
      'Absent': 'अनुपस्थित',
      'Half day': 'आधा दिन',
      'Pending': 'लंबित',
      'Leave': 'छुट्टी',
      'Apply for leave': 'छुट्टी के लिए आवेदन',
      'Leave type': 'छुट्टी का प्रकार',
      'Reason': 'कारण',
      'Start date': 'शुरू की तारीख',
      'End date': 'अंत की तारीख',

      // Pay
      'Latest payslip': 'नवीनतम पे स्लिप',
      'Gross': 'सकल',
      'Net': 'नेट',
      'Deductions': 'कटौती',
      'Reimbursements': 'रिइम्बर्समेंट',
      'New claim': 'नया दावा',
      'Amount': 'राशि',

      // Profile
      'Your profile': 'आपकी प्रोफ़ाइल',
      'Change password': 'पासवर्ड बदलें',
      'New password': 'नया पासवर्ड',
      'Confirm password': 'पासवर्ड पुष्टि करें',
    },
    Lang.bn: {
      // Auth
      'Sign in': 'সাইন ইন',
      'Sign out': 'সাইন আউট',
      'Sign up': 'সাইন আপ',
      'Continue': 'এগিয়ে যান',
      'Email or phone': 'ইমেইল বা ফোন',
      'Email': 'ইমেইল',
      'Mobile number': 'মোবাইল নম্বর',
      'Password': 'পাসওয়ার্ড',
      'Forgot password?': 'পাসওয়ার্ড ভুলে গেছেন?',
      'Welcome back': 'আবার স্বাগতম',
      '6-digit code': '৬-অঙ্কের কোড',
      'Verify & sign in': 'যাচাই ও সাইন ইন করুন',
      'Resend code': 'কোড আবার পাঠান',

      // Nav
      'Home': 'হোম',
      'Dashboard': 'ড্যাশবোর্ড',
      'Attendance': 'হাজিরা',
      'Daily': 'দৈনিক',
      'Employees': 'কর্মী',
      'Claims': 'দাবি',
      'Pay Runs': 'পে রান',
      'My Pay': 'আমার বেতন',
      'Profile': 'প্রোফাইল',
      'Documents': 'নথি',
      'Tax': 'কর',
      'Compliance': 'অনুপালন',
      'Notifications': 'বিজ্ঞপ্তি',
      'Settings': 'সেটিংস',
      'Language': 'ভাষা',

      // Common actions
      'Save': 'সংরক্ষণ করুন',
      'Cancel': 'বাতিল করুন',
      'Edit': 'সম্পাদনা',
      'Delete': 'মুছুন',
      'Remove': 'সরান',
      'View': 'দেখুন',
      'Add': 'যোগ করুন',
      'Apply': 'আবেদন করুন',
      'Submit': 'জমা দিন',
      'Approve': 'অনুমোদন',
      'Reject': 'প্রত্যাখ্যান',
      'Upload': 'আপলোড',
      'Download': 'ডাউনলোড',
      'Loading…': 'লোড হচ্ছে…',
      'Try again': 'আবার চেষ্টা করুন',
      'Today': 'আজ',
      'Yesterday': 'গতকাল',
      'Search': 'অনুসন্ধান',
      'No data yet.': 'এখনও কোনো ডেটা নেই।',

      // Attendance
      'Check in': 'চেক-ইন',
      'Check out': 'চেক-আউট',
      'Checked in at': 'চেক-ইন',
      'Present': 'উপস্থিত',
      'Absent': 'অনুপস্থিত',
      'Half day': 'অর্ধ দিন',
      'Pending': 'মুলতুবি',
      'Leave': 'ছুটি',
      'Apply for leave': 'ছুটির আবেদন',
      'Leave type': 'ছুটির ধরন',
      'Reason': 'কারণ',
      'Start date': 'শুরুর তারিখ',
      'End date': 'শেষ তারিখ',

      // Pay
      'Latest payslip': 'সর্বশেষ পে স্লিপ',
      'Gross': 'মোট',
      'Net': 'নিট',
      'Deductions': 'কর্তন',
      'Reimbursements': 'প্রতিদান',
      'New claim': 'নতুন দাবি',
      'Amount': 'পরিমাণ',

      // Profile
      'Your profile': 'আপনার প্রোফাইল',
      'Change password': 'পাসওয়ার্ড পরিবর্তন',
      'New password': 'নতুন পাসওয়ার্ড',
      'Confirm password': 'পাসওয়ার্ড নিশ্চিত করুন',
    },
  };

  /// Get the I18n bound to a BuildContext — rebuilds the widget tree on
  /// language change because we wrap MaterialApp with an InheritedNotifier.
  static I18n of(BuildContext context) {
    context.dependOnInheritedWidgetOfExactType<_I18nScope>();
    return instance;
  }
}

/// Wrap your MaterialApp in this so descendants rebuild when language
/// changes. Use it once at the very top of the widget tree.
class I18nScope extends StatefulWidget {
  const I18nScope({super.key, required this.child});
  final Widget child;

  @override
  State<I18nScope> createState() => _I18nScopeState();
}

class _I18nScopeState extends State<I18nScope> {
  @override
  void initState() {
    super.initState();
    I18n.instance.addListener(_onChange);
  }

  @override
  void dispose() {
    I18n.instance.removeListener(_onChange);
    super.dispose();
  }

  void _onChange() {
    if (!mounted) return;
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    return _I18nScope(
      lang: I18n.instance.lang,
      child: widget.child,
    );
  }
}

class _I18nScope extends InheritedWidget {
  const _I18nScope({required this.lang, required super.child});
  final Lang lang;

  @override
  bool updateShouldNotify(_I18nScope oldWidget) => lang != oldWidget.lang;
}

/// Compact picker — three pills side by side. Useful inside the Profile
/// screen or settings sheet. Native names so the user always recognises
/// their language.
class LanguageSwitcher extends StatelessWidget {
  const LanguageSwitcher({super.key});

  @override
  Widget build(BuildContext context) {
    final current = I18n.of(context).lang;
    return Wrap(
      spacing: 8,
      children: Lang.values.map((l) {
        final selected = l == current;
        return ChoiceChip(
          label: Text(l.native),
          selected: selected,
          onSelected: (_) => I18n.instance.setLang(l),
        );
      }).toList(),
    );
  }
}
