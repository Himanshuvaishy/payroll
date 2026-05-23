import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

// ─────────────────────────────────────────────────────────────────────────────
// Color tokens. Kept as compile-time constants because dozens of widgets use
// them in `const` contexts (BoxDecoration, TextStyle). Light values are the
// originals; dark values are the equivalents on the dark scaffold.
// ─────────────────────────────────────────────────────────────────────────────

const kBg = Color(0xFFF8FAFC); // slate-50
const kCard = Color(0xFFFFFFFF); // white
const kBorder = Color(0xFFCBD5E1); // slate-300
const kBorderSoft = Color(0xFFE2E8F0); // slate-200
const kText = Color(0xFF0F172A); // slate-900
const kSubText = Color(0xFF475569); // slate-600
const kMuted = Color(0xFF64748B); // slate-500

// Dark variants — mirror each light constant. Naming follows the same prefix
// so usage at call sites is obvious. We provide both compile-time constants
// AND a `context.payroll<Token>()` family below for widgets that DO have a
// BuildContext and want to switch automatically without ThemeNotifier reads.
//
// Palette shifted up one tier on 2026-05-22 ("dark theme too harsh / too
// black to work in") so the page no longer reads as pure void:
//   bg     slate-950 → slate-900
//   card   slate-900 → slate-800
//   border-soft slate-800 → slate-700
// The card now visibly LIFTS off the background instead of blending.
const kBgDark = Color(0xFF0F172A); // slate-900
const kCardDark = Color(0xFF1E293B); // slate-800
const kBorderDark = Color(0xFF475569); // slate-600 — was slate-700; bumped one
                                       // up to stay visible against the new
                                       // lighter card surface.
const kBorderSoftDark = Color(0xFF334155); // slate-700
const kTextDark = Color(0xFFF1F5F9); // slate-100
const kSubTextDark = Color(0xFFCBD5E1); // slate-300
const kMutedDark = Color(0xFF94A3B8); // slate-400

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

/// Context-aware color helpers — call inside `build()` to get the
/// light/dark-correct color for the current theme. Cheaper than
/// `Theme.of(context).colorScheme.X` because it skips the inherited-widget
/// dependency machinery and the result is just a Color.
extension PayrollColors on BuildContext {
  bool get isDarkMode => Theme.of(this).brightness == Brightness.dark;
  Color get pBg => isDarkMode ? kBgDark : kBg;
  Color get pCard => isDarkMode ? kCardDark : kCard;
  Color get pBorder => isDarkMode ? kBorderDark : kBorder;
  Color get pBorderSoft => isDarkMode ? kBorderSoftDark : kBorderSoft;
  Color get pText => isDarkMode ? kTextDark : kText;
  Color get pSubText => isDarkMode ? kSubTextDark : kSubText;
  Color get pMuted => isDarkMode ? kMutedDark : kMuted;
}

// ─────────────────────────────────────────────────────────────────────────────
// ThemeNotifier — owns the user's choice of theme mode, persists it to
// SharedPreferences, and exposes a ChangeNotifier so widgets that depend on
// it (mainly MaterialApp via AnimatedBuilder) rebuild on toggle.
// ─────────────────────────────────────────────────────────────────────────────

class ThemeNotifier extends ChangeNotifier {
  ThemeNotifier._();
  static final ThemeNotifier instance = ThemeNotifier._();

  static const _key = 'theme_mode'; // light | dark | system

  ThemeMode _mode = ThemeMode.light;
  ThemeMode get mode => _mode;

  Future<void> bootstrap() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final v = prefs.getString(_key);
      _mode = switch (v) {
        'dark' => ThemeMode.dark,
        'system' => ThemeMode.system,
        _ => ThemeMode.light,
      };
    } catch (_) {
      _mode = ThemeMode.light;
    }
    notifyListeners();
  }

  Future<void> setMode(ThemeMode m) async {
    _mode = m;
    notifyListeners();
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_key, switch (m) {
        ThemeMode.light => 'light',
        ThemeMode.dark => 'dark',
        ThemeMode.system => 'system',
      });
    } catch (_) {
      /* ignore — toggle is still in-memory */
    }
  }

  /// Cycles light → dark → system → light. Used by the topbar toggle.
  Future<void> toggle() async {
    final next = switch (_mode) {
      ThemeMode.light => ThemeMode.dark,
      ThemeMode.dark => ThemeMode.system,
      ThemeMode.system => ThemeMode.light,
    };
    await setMode(next);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ThemeData builders — light and dark. Both share the Material 3 indigo seed
// so the brand color reads consistently across modes.
// ─────────────────────────────────────────────────────────────────────────────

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

// ─────────────────────────────────────────────────────────────────────────────
// Calendar chip — used by the employee's own attendance calendar and the
// admin's per-employee detail calendar to render each day as a uniformly-
// sized colored chip. The fill is a soft tint of the state color so all
// states (Present / Absent / Leave / Half day / Pending / Off) read at a
// glance, and today gets a ring INSIDE the chip rather than wrapping the
// cell (which used to shrink today vs its row neighbours).
// ─────────────────────────────────────────────────────────────────────────────

Widget calendarChip(int day, Color stateColor,
    {bool faded = false, bool isToday = false}) {
  // Sunday / future / before-joining come in as kMuted — we draw those
  // as plain text without any background tint so they recede into the
  // grid. Every "real" state (present/absent/leave/etc) gets a fill.
  final bool isNeutral = stateColor == kMuted;
  final Color textColor = faded ? stateColor.withValues(alpha: 0.55) : stateColor;
  final Color fillColor =
      isNeutral ? Colors.transparent : stateColor.withValues(alpha: 0.16);

  return Center(
    child: Container(
      width: 34,
      height: 34,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: fillColor,
        shape: BoxShape.circle,
        border: isToday
            ? Border.all(color: kIndigo, width: 2)
            : null,
      ),
      child: Text(
        '$day',
        style: TextStyle(
          color: textColor,
          fontSize: 13,
          fontWeight: FontWeight.w600,
        ),
      ),
    ),
  );
}

/// Small horizontal strip explaining what each chip color means.
/// Lives under the calendar so first-time users can decode the grid
/// without guessing.
class CalendarLegend extends StatelessWidget {
  const CalendarLegend();

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      child: Wrap(
        spacing: 12,
        runSpacing: 6,
        children: const [
          LegendDot(color: kEmerald, label: 'Present'),
          LegendDot(color: kAmber, label: 'Half / Pending'),
          LegendDot(color: kRose, label: 'Absent'),
          LegendDot(color: kViolet, label: 'Approved leave'),
          LegendDot(color: kAmber, label: 'Pending leave'),
          LegendDot(color: kMuted, label: 'Off / future', plain: true),
        ],
      ),
    );
  }
}

class LegendDot extends StatelessWidget {
  final Color color;
  final String label;
  final bool plain;
  const LegendDot(
      {required this.color, required this.label, this.plain = false});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 12,
          height: 12,
          decoration: BoxDecoration(
            color: plain ? Colors.transparent : color.withValues(alpha: 0.20),
            border: plain ? Border.all(color: color, width: 1) : null,
            shape: BoxShape.circle,
          ),
        ),
        const SizedBox(width: 5),
        Text(
          label,
          style: TextStyle(
            color: context.pSubText,
            fontSize: 11,
            fontWeight: FontWeight.w500,
          ),
        ),
      ],
    );
  }
}

ThemeData buildDarkTheme() {
  return ThemeData(
    useMaterial3: true,
    brightness: Brightness.dark,
    scaffoldBackgroundColor: kBgDark,
    colorScheme: ColorScheme.fromSeed(
      seedColor: kIndigo,
      brightness: Brightness.dark,
      surface: kCardDark,
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: kCardDark,
      surfaceTintColor: Colors.transparent,
      foregroundColor: kTextDark,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      iconTheme: IconThemeData(color: kSubTextDark),
      titleTextStyle: TextStyle(
        color: kTextDark,
        fontSize: 18,
        fontWeight: FontWeight.w600,
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      // Input wells sit one tier ABOVE the card (kCardDark = slate-800)
      // so the field visibly presses out of the card surface instead of
      // disappearing into it. slate-700 ≈ #334155.
      fillColor: const Color(0xFF334155),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: kBorderDark),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: kBorderDark),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: kIndigoSoft, width: 1.5),
      ),
      labelStyle: const TextStyle(color: kSubTextDark, fontSize: 12),
      hintStyle: const TextStyle(color: kMutedDark),
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
    ),
    elevatedButtonTheme: ElevatedButtonThemeData(
      style: ElevatedButton.styleFrom(
        backgroundColor: kIndigoSoft,
        foregroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        padding: const EdgeInsets.symmetric(vertical: 14),
        textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: kTextDark,
        side: const BorderSide(color: kBorderDark),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        padding: const EdgeInsets.symmetric(vertical: 14),
      ),
    ),
    textTheme: const TextTheme(
      bodyMedium: TextStyle(color: kTextDark),
      bodyLarge: TextStyle(color: kTextDark),
      titleMedium: TextStyle(color: kTextDark, fontWeight: FontWeight.w600),
      titleLarge: TextStyle(color: kTextDark, fontWeight: FontWeight.w700),
    ),
    cardColor: kCardDark,
    dividerColor: kBorderSoftDark,
    // NavigationBar labels: by default Material 3 renders the unselected
    // labels at reduced opacity off `onSurface`, which on the new lifted
    // slate-800 card surface comes out as nearly invisible slate-500.
    // Pin them at slate-300 (kSubTextDark) so all four destinations are
    // readable; selected stays indigo via labelTextStyle's
    // MaterialState.selected variant.
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: kCardDark,
      indicatorColor: kIndigo.withValues(alpha: 0.20),
      labelTextStyle: WidgetStateProperty.resolveWith<TextStyle>((states) {
        if (states.contains(WidgetState.selected)) {
          return const TextStyle(
            color: kIndigoSoft,
            fontSize: 12,
            fontWeight: FontWeight.w600,
          );
        }
        return const TextStyle(
          color: kSubTextDark,
          fontSize: 12,
        );
      }),
      iconTheme: WidgetStateProperty.resolveWith<IconThemeData>((states) {
        if (states.contains(WidgetState.selected)) {
          return const IconThemeData(color: kIndigoSoft);
        }
        return const IconThemeData(color: kSubTextDark);
      }),
    ),
  );
}
