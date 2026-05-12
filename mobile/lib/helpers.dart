import 'package:intl/intl.dart';

/// Auto-prefix +91 for Indian 10-digit mobile numbers, mirroring the web app.
String normalizeIndianPhone(String raw) {
  final v = raw.trim().replaceAll(RegExp(r'[\s\-\(\)]'), '');
  if (v.isEmpty) return v;
  if (v.startsWith('+')) return v;
  if (RegExp(r'^[6-9]\d{9}$').hasMatch(v)) return '+91$v';
  if (RegExp(r'^91[6-9]\d{9}$').hasMatch(v)) return '+$v';
  if (RegExp(r'^0[6-9]\d{9}$').hasMatch(v)) return '+91${v.substring(1)}';
  return v;
}

bool isEmail(String s) => s.trim().contains('@');

String fmtRupees(num n) {
  final f = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);
  return f.format(n);
}

String fmtMonthYear(DateTime d) {
  return DateFormat('MMM yyyy').format(d);
}

String fmtFullDate(DateTime d) {
  return DateFormat('EEE, d MMM yyyy').format(d);
}

DateTime? parseDate(String? s) {
  if (s == null || s.isEmpty) return null;
  return DateTime.tryParse(s);
}
