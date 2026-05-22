import 'package:flutter/material.dart';

import '../api.dart';
import '../theme.dart';

/// Last-N-months attendance % line chart for the admin's per-employee
/// view. Pure CustomPainter — no fl_chart dependency. Mirrors the web's
/// SVG component (frontend/src/.../attendance-trend.tsx) so the two
/// surfaces read the same.
///
/// Tap any point to see the worked / working / absent / leave breakdown
/// for that month. Without a tap, the most-recent month's tooltip is
/// shown so the admin always sees at least one set of numbers without
/// having to interact.
class AttendanceTrendChart extends StatefulWidget {
  final int employeeId;
  final int months;
  const AttendanceTrendChart({
    super.key,
    required this.employeeId,
    this.months = 6,
  });

  @override
  State<AttendanceTrendChart> createState() => _AttendanceTrendChartState();
}

class _TrendMonth {
  final String month; // YYYY-MM
  final String label;
  final int workingDays;
  final int absent;
  final double leaveDays;
  final double worked;
  final double rate;
  _TrendMonth(this.month, this.label, this.workingDays, this.absent,
      this.leaveDays, this.worked, this.rate);

  factory _TrendMonth.from(Map<String, dynamic> m) {
    double asD(dynamic v) => v is num ? v.toDouble() : 0.0;
    int asI(dynamic v) => v is num ? v.toInt() : 0;
    return _TrendMonth(
      (m['month'] ?? '').toString(),
      (m['label'] ?? '').toString(),
      asI(m['working_days']),
      asI(m['absent']),
      asD(m['leave_days']),
      asD(m['worked']),
      asD(m['rate']),
    );
  }
}

class _AttendanceTrendChartState extends State<AttendanceTrendChart> {
  List<_TrendMonth>? _series;
  String? _err;
  int? _selectedIdx;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await Api.instance.get(
          '/employees/${widget.employeeId}/attendance-trend?months=${widget.months}');
      if (!mounted) return;
      final list = ((r as Map)['data'] as Map)['months'] as List;
      setState(() {
        _series = list
            .whereType<Map<String, dynamic>>()
            .map(_TrendMonth.from)
            .toList(growable: false);
        _err = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _err = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_err != null) {
      return Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: kRose.withValues(alpha: 0.1),
          border: Border.all(color: kRose.withValues(alpha: 0.4)),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Text('Trend failed: $_err',
            style: const TextStyle(color: kRoseDark, fontSize: 12)),
      );
    }
    if (_series == null) {
      return Container(
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(
          color: context.pCard,
          border: Border.all(color: context.pBorderSoft),
          borderRadius: BorderRadius.circular(12),
        ),
        child: const Center(
          child: SizedBox(
            height: 24,
            width: 24,
            child: CircularProgressIndicator(strokeWidth: 2.5),
          ),
        ),
      );
    }
    final s = _series!;
    if (s.isEmpty) {
      return const SizedBox.shrink();
    }

    final latest = s.last;
    final avg = s.fold<double>(0, (a, m) => a + m.rate) / s.length;

    // Default to highlighting the latest month so the admin always
    // sees one set of numbers without having to tap.
    final idx = _selectedIdx ?? s.length - 1;
    final hi = s[idx];

    return Container(
      padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
      decoration: BoxDecoration(
        color: context.pCard,
        border: Border.all(color: context.pBorderSoft),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        // Header row: title on the left, latest % + avg % on the right.
        Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(
                'Attendance trend',
                style: TextStyle(
                  color: context.pText,
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                'Last ${s.length} months · % working days worked',
                style: TextStyle(color: context.pSubText, fontSize: 11),
              ),
            ]),
          ),
          _headlinePct('${(latest.rate * 100).round()}%', 'this month', kEmerald, context),
          const SizedBox(width: 12),
          _headlinePct('${(avg * 100).round()}%', 'avg', context.pText, context),
        ]),
        const SizedBox(height: 14),

        // Chart canvas — fixed aspect ratio so it doesn't stretch
        // weirdly on tablets. Tap detection runs against the raw
        // CustomPaint area.
        LayoutBuilder(builder: (ctx, c) {
          final width = c.maxWidth;
          const height = 160.0;
          return GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTapDown: (d) {
              final box = _xToIndex(d.localPosition.dx, width, s.length);
              if (box != null) setState(() => _selectedIdx = box);
            },
            child: CustomPaint(
              size: Size(width, height),
              painter: _TrendPainter(
                series: s,
                selectedIdx: idx,
                isDark: Theme.of(ctx).brightness == Brightness.dark,
              ),
            ),
          );
        }),

        const SizedBox(height: 10),

        // Detail card for the currently-highlighted month. Two-col
        // grid: Worked / Absent / Leave / Rate. Matches the web
        // tooltip structure 1:1.
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            color: kIndigo.withValues(alpha: 0.06),
            border: Border.all(color: kIndigo.withValues(alpha: 0.25)),
            borderRadius: BorderRadius.circular(10),
          ),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(
              hi.label,
              style: TextStyle(
                color: context.pText,
                fontSize: 13,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 6),
            Row(children: [
              Expanded(child: _kv('Worked', '${_fmt(hi.worked)} / ${hi.workingDays}', kEmerald, context)),
              Expanded(child: _kv('Absent', '${hi.absent}', kRose, context)),
            ]),
            const SizedBox(height: 4),
            Row(children: [
              Expanded(child: _kv('Leave', _fmt(hi.leaveDays), kViolet, context)),
              Expanded(child: _kv('Rate', '${(hi.rate * 100).round()}%', context.pText, context)),
            ]),
          ]),
        ),
      ]),
    );
  }

  Widget _headlinePct(String pct, String label, Color tone, BuildContext context) {
    return Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
      Text(
        pct,
        style: TextStyle(
          color: tone,
          fontSize: 18,
          fontWeight: FontWeight.w700,
          fontFamily: 'monospace',
        ),
      ),
      Text(label,
          style: TextStyle(color: context.pSubText, fontSize: 10)),
    ]);
  }

  Widget _kv(String k, String v, Color tone, BuildContext context) {
    return Row(children: [
      Text('$k  ',
          style: TextStyle(color: context.pSubText, fontSize: 11)),
      Text(
        v,
        style: TextStyle(
          color: tone,
          fontSize: 12,
          fontWeight: FontWeight.w600,
          fontFamily: 'monospace',
        ),
      ),
    ]);
  }

  String _fmt(double v) {
    return v == v.roundToDouble() ? v.toInt().toString() : v.toStringAsFixed(1);
  }

  int? _xToIndex(double x, double width, int n) {
    if (n == 0) return null;
    const padL = 32.0;
    const padR = 8.0;
    final inner = (width - padL - padR).clamp(1.0, double.infinity);
    final rel = ((x - padL) / inner).clamp(0.0, 1.0);
    return (rel * (n - 1)).round();
  }
}

class _TrendPainter extends CustomPainter {
  final List<_TrendMonth> series;
  final int selectedIdx;
  final bool isDark;

  _TrendPainter({
    required this.series,
    required this.selectedIdx,
    required this.isDark,
  });

  static const padL = 32.0;
  static const padR = 8.0;
  static const padT = 8.0;
  static const padB = 24.0;

  @override
  void paint(Canvas canvas, Size size) {
    final innerW = size.width - padL - padR;
    final innerH = size.height - padT - padB;
    final n = series.length;
    if (n == 0) return;

    final axisColor =
        isDark ? const Color(0xFF334155) : const Color(0xFFE2E8F0);
    final mutedColor =
        isDark ? const Color(0xFF94A3B8) : const Color(0xFF64748B);
    final lineColor = kEmerald;

    final axisPaint = Paint()
      ..color = axisColor
      ..strokeWidth = 1;

    // Y-axis ticks at 0/50/100%.
    for (final t in const [0.0, 0.5, 1.0]) {
      final y = padT + innerH * (1 - t);
      final isBaseline = t == 0;
      _drawDashedLine(
        canvas,
        Offset(padL, y),
        Offset(size.width - padR, y),
        axisPaint,
        dashed: !isBaseline,
      );
      final tp = TextPainter(
        text: TextSpan(
          text: '${(t * 100).round()}%',
          style: TextStyle(color: mutedColor, fontSize: 9, fontFamily: 'monospace'),
        ),
        textDirection: TextDirection.ltr,
      )..layout();
      tp.paint(canvas, Offset(padL - tp.width - 4, y - tp.height / 2));
    }

    // Build points.
    final pts = <Offset>[];
    for (var i = 0; i < n; i++) {
      final x = n == 1
          ? padL + innerW / 2
          : padL + innerW * (i / (n - 1));
      final y = padT + innerH * (1 - series[i].rate.clamp(0.0, 1.0));
      pts.add(Offset(x, y));
    }

    // Filled area under the curve (low alpha).
    final area = Path()..moveTo(pts.first.dx, padT + innerH);
    for (final p in pts) {
      area.lineTo(p.dx, p.dy);
    }
    area.lineTo(pts.last.dx, padT + innerH);
    area.close();
    final areaPaint = Paint()
      ..color = lineColor.withValues(alpha: 0.12)
      ..style = PaintingStyle.fill;
    canvas.drawPath(area, areaPaint);

    // The trend line itself.
    final linePaint = Paint()
      ..color = lineColor
      ..strokeWidth = 2.4
      ..style = PaintingStyle.stroke
      ..strokeJoin = StrokeJoin.round
      ..strokeCap = StrokeCap.round;
    final linePath = Path()..moveTo(pts.first.dx, pts.first.dy);
    for (final p in pts.skip(1)) {
      linePath.lineTo(p.dx, p.dy);
    }
    canvas.drawPath(linePath, linePaint);

    // Dots + x-axis labels.
    final dotPaint = Paint()..color = lineColor;
    final dotRing = Paint()
      ..color = isDark ? const Color(0xFF0F172A) : Colors.white
      ..strokeWidth = 2
      ..style = PaintingStyle.stroke;

    for (var i = 0; i < n; i++) {
      final isSelected = i == selectedIdx;
      final r = isSelected ? 5.5 : 3.5;
      canvas.drawCircle(pts[i], r, dotPaint);
      if (!isSelected) {
        canvas.drawCircle(pts[i], r, dotRing);
      }
      // Month label.
      final tp = TextPainter(
        text: TextSpan(
          text: series[i].label,
          style: TextStyle(color: mutedColor, fontSize: 9),
        ),
        textDirection: TextDirection.ltr,
      )..layout();
      tp.paint(canvas,
          Offset(pts[i].dx - tp.width / 2, size.height - padB + 6));
    }

    // Vertical guide line for the selected month so the eye traces
    // from the dot down to its label.
    if (selectedIdx >= 0 && selectedIdx < n) {
      final guide = Paint()
        ..color = kIndigo.withValues(alpha: 0.35)
        ..strokeWidth = 1;
      _drawDashedLine(
        canvas,
        Offset(pts[selectedIdx].dx, padT),
        Offset(pts[selectedIdx].dx, padT + innerH),
        guide,
        dashed: true,
      );
    }
  }

  void _drawDashedLine(Canvas canvas, Offset a, Offset b, Paint paint,
      {bool dashed = false}) {
    if (!dashed) {
      canvas.drawLine(a, b, paint);
      return;
    }
    const dashOn = 4.0;
    const dashOff = 4.0;
    final dx = b.dx - a.dx;
    final dy = b.dy - a.dy;
    final dist = (dx * dx + dy * dy);
    if (dist == 0) return;
    final len = (b - a).distance;
    final ux = dx / len;
    final uy = dy / len;
    double t = 0;
    while (t < len) {
      final from = Offset(a.dx + ux * t, a.dy + uy * t);
      final endT = (t + dashOn).clamp(0, len).toDouble();
      final to = Offset(a.dx + ux * endT, a.dy + uy * endT);
      canvas.drawLine(from, to, paint);
      t += dashOn + dashOff;
    }
  }

  @override
  bool shouldRepaint(covariant _TrendPainter old) =>
      old.series != series ||
      old.selectedIdx != selectedIdx ||
      old.isDark != isDark;
}
