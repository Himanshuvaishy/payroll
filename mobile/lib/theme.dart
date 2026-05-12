import 'package:flutter/material.dart';

const kBg = Color(0xFFF8FAFC); // slate-50
const kCard = Color(0xFFFFFFFF); // white
const kBorder = Color(0xFFCBD5E1); // slate-300
const kBorderSoft = Color(0xFFE2E8F0); // slate-200
const kText = Color(0xFF0F172A); // slate-900
const kSubText = Color(0xFF475569); // slate-600
const kMuted = Color(0xFF64748B); // slate-500
const kIndigo = Color(0xFF6366F1);
const kIndigoSoft = Color(0xFF818CF8);
const kEmerald = Color(0xFF10B981);
const kEmeraldDark = Color(0xFF047857);
const kAmber = Color(0xFFF59E0B);
const kAmberDark = Color(0xFFB45309);
const kRose = Color(0xFFF43F5E);
const kRoseDark = Color(0xFFBE123C);
const kViolet = Color(0xFFA855F7);
const kVioletDark = Color(0xFF7E22CE);

ThemeData buildTheme() {
  return ThemeData(
    useMaterial3: true,
    brightness: Brightness.light,
    scaffoldBackgroundColor: kBg,
    colorScheme: ColorScheme.fromSeed(
      seedColor: kIndigo,
      brightness: Brightness.light,
      surface: Colors.white,
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
      foregroundColor: kText,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      iconTheme: IconThemeData(color: kSubText),
      titleTextStyle: TextStyle(
        color: kText,
        fontSize: 18,
        fontWeight: FontWeight.w600,
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Colors.white,
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: kBorder),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: kBorder),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: kIndigo, width: 1.5),
      ),
      labelStyle: const TextStyle(color: kSubText, fontSize: 12),
      hintStyle: const TextStyle(color: kMuted),
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
    ),
    elevatedButtonTheme: ElevatedButtonThemeData(
      style: ElevatedButton.styleFrom(
        backgroundColor: kIndigo,
        foregroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        padding: const EdgeInsets.symmetric(vertical: 14),
        textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: kText,
        side: const BorderSide(color: kBorder),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        padding: const EdgeInsets.symmetric(vertical: 14),
      ),
    ),
    textTheme: const TextTheme(
      bodyMedium: TextStyle(color: kText),
      bodyLarge: TextStyle(color: kText),
      titleMedium: TextStyle(color: kText, fontWeight: FontWeight.w600),
      titleLarge: TextStyle(color: kText, fontWeight: FontWeight.w700),
    ),
    cardColor: Colors.white,
    dividerColor: kBorderSoft,
  );
}
