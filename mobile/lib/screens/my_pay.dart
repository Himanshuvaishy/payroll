import 'package:flutter/material.dart';

import '../api.dart';
import '../helpers.dart';
import '../theme.dart';

class MyPayScreen extends StatefulWidget {
  const MyPayScreen({super.key});
  @override
  State<MyPayScreen> createState() => _MyPayScreenState();
}

class _MyPayScreenState extends State<MyPayScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tab;
  List<dynamic> _payslips = const [];
  Map<String, dynamic>? _salary;
  bool _loading = true;
  String? _err;

  @override
  void initState() {
    super.initState();
    _tab = TabController(length: 2, vsync: this);
    _load();
  }

  Future<void> _load() async {
    try {
      final ps = await Api.instance.get('/payslips/me');
      final me = await Api.instance.get('/employees/me');
      final empId = (me as Map<String, dynamic>)['data']['id'] as int;
      final sal = await Api.instance.get('/employees/$empId/salary');
      setState(() {
        _payslips = (ps as Map<String, dynamic>)['data'] as List;
        _salary = (sal as Map<String, dynamic>)['data'] as Map<String, dynamic>?;
        _loading = false;
      });
    } on ApiException catch (e) {
      setState(() {
        _err = e.message;
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_err != null) {
      return Center(child: Text(_err!, style: const TextStyle(color: kRose)));
    }

    return Column(children: [
      TabBar(
        controller: _tab,
        labelColor: kIndigoSoft,
        unselectedLabelColor: context.pSubText,
        indicatorColor: kIndigoSoft,
        tabs: const [Tab(text: 'Pay Slips'), Tab(text: 'Compensation')],
      ),
      Expanded(
        child: TabBarView(controller: _tab, children: [
          _paySlipsTab(),
          _compensationTab(),
        ]),
      ),
    ]);
  }

  Widget _paySlipsTab() {
    if (_payslips.isEmpty) {
      return Center(
          child: Text('No payslips yet.', style: TextStyle(color: context.pSubText)));
    }
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: _payslips.length,
      separatorBuilder: (_, __) => const SizedBox(height: 8),
      itemBuilder: (_, i) {
        final p = _payslips[i] as Map<String, dynamic>;
        final snap = (p['snapshot'] as Map<String, dynamic>?) ?? {};
        final start = snap['period_start']?.toString() ?? '';
        final dt = parseDate(start);
        final monthLabel = dt == null ? start : fmtMonthYear(dt);
        return Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: context.pBg,
            border: Border.all(color: context.pBorder),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(monthLabel,
                    style: const TextStyle(
                        color: kIndigoSoft, fontWeight: FontWeight.w600)),
                const SizedBox(height: 2),
                Text('Gross ${fmtRupees(num.parse(p['gross'].toString()))}',
                    style: TextStyle(color: context.pSubText, fontSize: 12)),
              ]),
            ),
            Text(fmtRupees(num.parse(p['net'].toString())),
                style: const TextStyle(
                    color: kEmerald,
                    fontSize: 16,
                    fontWeight: FontWeight.w700)),
          ]),
        );
      },
    );
  }

  Widget _compensationTab() {
    if (_salary == null) {
      return Center(
          child: Text(
              "Salary structure not configured yet.\nPlease contact your admin.",
              textAlign: TextAlign.center,
              style: TextStyle(color: context.pSubText)));
    }

    final annual = num.parse(_salary!['ctc_annual'].toString());
    final components = (_salary!['components'] as List?) ?? const [];
    final earnings = components.where((c) => (c as Map)['kind'] == 'earning').toList();
    final monthlyGross = earnings.fold<num>(
        0, (s, c) => s + num.parse((c as Map)['amount'].toString()));

    return ListView(padding: const EdgeInsets.all(16), children: [
      Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: context.pBg,
          border: Border.all(color: context.pBorder),
          borderRadius: BorderRadius.circular(14),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('ANNUAL CTC',
              style:
                  TextStyle(color: context.pMuted, fontSize: 10, letterSpacing: 1.2)),
          const SizedBox(height: 8),
          Text(fmtRupees(annual),
              style: TextStyle(
                  color: context.pText,
                  fontSize: 32,
                  fontWeight: FontWeight.w700)),
          const SizedBox(height: 12),
          _row('Fixed', monthlyGross * 12, kEmerald),
          _row('Variable', 0, kIndigoSoft),
          _row('Other', annual - monthlyGross * 12, kViolet),
        ]),
      ),
      const SizedBox(height: 16),
      Text('Monthly earning components',
          style: TextStyle(
              color: context.pMuted, fontSize: 10, letterSpacing: 1.2)),
      const SizedBox(height: 8),
      Container(
        decoration: BoxDecoration(
          color: context.pBg,
          border: Border.all(color: context.pBorder),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Column(
          children: [
            for (final c in earnings)
              _compRow((c as Map)['label'].toString(),
                  num.parse(c['amount'].toString())),
            Container(
              decoration: const BoxDecoration(
                color: Color(0xFF0F172A),
                borderRadius: BorderRadius.vertical(bottom: Radius.circular(12)),
              ),
              child: _compRow('Total', monthlyGross, bold: true),
            ),
          ],
        ),
      ),
    ]);
  }

  Widget _row(String label, num value, Color dot) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(children: [
        Container(
            width: 10,
            height: 10,
            decoration: BoxDecoration(color: dot, shape: BoxShape.circle)),
        const SizedBox(width: 8),
        Text(label, style: TextStyle(color: context.pText, fontSize: 13)),
        const Spacer(),
        Text(fmtRupees(value),
            style: TextStyle(color: context.pText, fontSize: 13)),
      ]),
    );
  }

  Widget _compRow(String label, num amount, {bool bold = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      child: Row(children: [
        Expanded(
          child: Text(label,
              style: TextStyle(
                  color: context.pText,
                  fontWeight: bold ? FontWeight.w700 : FontWeight.w500,
                  fontSize: 13)),
        ),
        Text('${fmtRupees(amount)} / mo',
            style: TextStyle(
                color: context.pText,
                fontWeight: bold ? FontWeight.w700 : FontWeight.w500,
                fontSize: 13)),
      ]),
    );
  }
}
