import 'package:flutter/material.dart';

import '../api.dart';
import '../auth.dart';
import '../helpers.dart';
import '../i18n.dart';
import '../theme.dart';

class TaxScreen extends StatefulWidget {
  const TaxScreen({super.key});
  @override
  State<TaxScreen> createState() => _TaxScreenState();
}

class _TaxScreenState extends State<TaxScreen> {
  bool _loading = true;
  String? _err;

  // Employee view — single projection. Populated when the signed-in
  // user has their own employee record.
  Map<String, dynamic>? _self;

  // Admin view — per-employee projection list. Populated when the
  // signed-in user is admin/owner. Co-exists with _self for an admin
  // who also has an employee record (e.g. founder-as-payroll-employee).
  List<Map<String, dynamic>>? _all;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _err = null;
    });
    final me = Auth.instance.me;
    final isAdmin = me?.isAdmin == true;

    // For admins: fetch the company-wide table. Don't bail out on
    // failure of the self-view — owner accounts often have no
    // employee record and that's expected.
    if (isAdmin) {
      try {
        final r = await Api.instance.get('/tax/projection/all');
        if (r is Map && r['data'] is List) {
          _all = (r['data'] as List).cast<Map<String, dynamic>>();
        }
      } on ApiException catch (e) {
        _err = e.message;
      } catch (_) {
        _err = 'Could not load company-wide tax projections.';
      }
    }

    // For employees (or admins who also have a salary structure):
    // pull their own projection. 404 from this endpoint just means
    // "no employee record" — don't surface it as an error if the
    // admin view above already loaded.
    try {
      final r = await Api.instance.get('/tax/projection');
      if (r is Map && r['data'] is Map) {
        _self = (r['data'] as Map).cast<String, dynamic>();
      }
    } on ApiException catch (e) {
      // Owner-only accounts hit "no_employee_record" — swallow.
      if (!isAdmin) _err = e.message;
    } catch (_) {
      if (!isAdmin) _err = 'Could not load tax projection.';
    }

    if (mounted) setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) {
    final t = I18n.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(t.tr('Tax Deductions'))),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : _err != null && _all == null && _self == null
                ? ListView(
                    padding: const EdgeInsets.all(20),
                    children: [Text(_err!)],
                  )
                : _body(t),
      ),
    );
  }

  Widget _body(I18n t) {
    final widgets = <Widget>[];

    if (_all != null) widgets.addAll(_adminTable(t));
    if (_self != null) widgets.addAll(_selfCard(t));

    if (widgets.isEmpty) {
      widgets.add(Padding(
        padding: const EdgeInsets.all(20),
        child: Text(
          t.tr('No tax data yet. Add a salary structure for an employee to see projections here.'),
          style: TextStyle(color: context.pSubText, fontSize: 13),
        ),
      ));
    }

    return ListView(
      padding: const EdgeInsets.all(16),
      children: widgets,
    );
  }

  List<Widget> _adminTable(I18n t) {
    final rows = _all!;
    final totalTax = rows.fold<num>(0, (s, r) {
      final regime = r['recommendation']?.toString() == 'new'
          ? (r['new_regime'] as Map?)
          : (r['old_regime'] as Map?);
      return s + (_num(regime?['total_tax']));
    });
    final totalMonthlyTds = rows.fold<num>(0, (s, r) {
      final regime = r['recommendation']?.toString() == 'new'
          ? (r['new_regime'] as Map?)
          : (r['old_regime'] as Map?);
      return s + _num(regime?['monthly_tds']);
    });
    final totalGross = rows.fold<num>(0, (s, r) => s + _num(r['annual_gross']));
    final withSalary = rows.where((r) => r['has_salary'] == true).length;

    return [
      // Summary mini-cards
      Row(children: [
        Expanded(child: _summary(t.tr('Employees'), '${rows.length}', '$withSalary ${t.tr('with salary')}', kIndigo)),
        const SizedBox(width: 8),
        Expanded(child: _summary(t.tr('Annual gross'), fmtRupees(totalGross), t.tr('combined'), kEmerald)),
      ]),
      const SizedBox(height: 8),
      Row(children: [
        Expanded(child: _summary(t.tr('Monthly TDS'), fmtRupees(totalMonthlyTds), t.tr('recommended regime'), kAmber)),
        const SizedBox(width: 8),
        Expanded(child: _summary(t.tr('Annual tax'), fmtRupees(totalTax), t.tr('optimised'), kRose)),
      ]),
      const SizedBox(height: 16),
      Text(t.tr('Per-employee projection'),
          style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14, color: context.pText)),
      const SizedBox(height: 8),
      // Each row: name + annual_gross + tap to view employee detail
      for (final r in rows) _adminRow(t, r),
      const SizedBox(height: 12),
    ];
  }

  Widget _adminRow(I18n t, Map<String, dynamic> r) {
    final emp = (r['employee'] as Map?) ?? {};
    final regime = r['recommendation']?.toString() == 'new'
        ? (r['new_regime'] as Map?)
        : (r['old_regime'] as Map?);
    final hasSalary = r['has_salary'] == true;
    final monthlyTds = _num(regime?['monthly_tds']);
    final netMonthly = _num(regime?['net_in_hand_monthly']);
    final annualGross = _num(r['annual_gross']);

    return InkWell(
      onTap: () {
        if (!hasSalary) {
          // No salary structure to drill into — bounce admin to web
          // employee detail where they can add one.
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(t.tr('No salary set — open this employee on the web to add a structure.')),
              behavior: SnackBarBehavior.floating,
            ),
          );
        }
      },
      borderRadius: BorderRadius.circular(10),
      child: Container(
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: context.pCard,
          border: Border.all(color: context.pBorderSoft),
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(emp['name']?.toString() ?? emp['employee_code']?.toString() ?? '—',
                  style: TextStyle(fontWeight: FontWeight.w600, color: context.pText)),
              const SizedBox(height: 2),
              Text(emp['employee_code']?.toString() ?? '—',
                  style: TextStyle(color: context.pMuted, fontSize: 11, fontFamily: 'monospace')),
              const SizedBox(height: 6),
              if (hasSalary)
                Wrap(spacing: 6, runSpacing: 4, children: [
                  _chip(t.tr('Gross'), fmtRupees(annualGross), kEmerald),
                  _chip(t.tr('TDS/mo'), fmtRupees(monthlyTds), kAmber),
                  _chip(t.tr('In-hand/mo'), fmtRupees(netMonthly), kIndigo),
                  _chip(t.tr('regime').toUpperCase(),
                      (r['recommendation']?.toString() ?? '—').toUpperCase(),
                      kViolet),
                ])
              else
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: kAmber.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(99),
                  ),
                  child: Text(t.tr('No salary set'),
                      style: const TextStyle(color: kAmberDark, fontSize: 11, fontWeight: FontWeight.w600)),
                ),
            ]),
          ),
        ]),
      ),
    );
  }

  Widget _chip(String label, String value, Color tone) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(99),
      ),
      child: Text('$label: $value',
          style: TextStyle(color: tone, fontSize: 10, fontWeight: FontWeight.w600)),
    );
  }

  Widget _summary(String label, String value, String sub, Color tone) {
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.08),
        border: Border.all(color: tone.withValues(alpha: 0.3)),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label.toUpperCase(),
            style: TextStyle(color: context.pMuted, fontSize: 9, letterSpacing: 1)),
        const SizedBox(height: 4),
        Text(value,
            style: TextStyle(color: tone, fontSize: 16, fontWeight: FontWeight.w700)),
        const SizedBox(height: 2),
        Text(sub, style: TextStyle(color: context.pMuted, fontSize: 10)),
      ]),
    );
  }

  // ----- Self (employee) view -----

  List<Widget> _selfCard(I18n t) {
    final d = _self!;
    // The /tax/projection response carries new_regime + old_regime;
    // pick the one we recommend.
    final regime = d['recommendation']?.toString() ?? 'new';
    final chosen = regime == 'new'
        ? (d['new_regime'] as Map?)
        : (d['old_regime'] as Map?);
    final annualGross = _num(d['annual_gross']);
    final annualTax = _num(chosen?['total_tax']);
    final monthlyTds = _num(chosen?['monthly_tds']);
    final netInHandMonthly = _num(chosen?['net_in_hand_monthly']);
    final taxableIncome = _num(chosen?['taxable_income']);
    final deductions = _num((chosen?['chapter_via'] as Map?)?['total']);

    return [
      Text(t.tr('Your projection'),
          style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14, color: context.pText)),
      const SizedBox(height: 8),
      Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(t.tr('Annual tax (FY)'),
                  style: TextStyle(fontSize: 12, color: context.pSubText)),
              const SizedBox(height: 4),
              Text(fmtRupees(annualTax),
                  style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w700)),
              const SizedBox(height: 8),
              Chip(
                label: Text('${regime.toUpperCase()} ${t.tr('regime')}'),
                visualDensity: VisualDensity.compact,
              ),
            ],
          ),
        ),
      ),
      const SizedBox(height: 12),
      _row(t.tr('Monthly TDS'), fmtRupees(monthlyTds)),
      _row(t.tr('In-hand monthly'), fmtRupees(netInHandMonthly)),
      _row(t.tr('Annual gross'), fmtRupees(annualGross)),
      _row(t.tr('Taxable income'), fmtRupees(taxableIncome)),
      _row(t.tr('Total deductions'), fmtRupees(deductions)),
      const SizedBox(height: 16),
      Text(
          t.tr('Numbers are projections based on your current salary structure and the selected tax regime.'),
          style: TextStyle(fontSize: 11, color: context.pMuted)),
    ];
  }

  Widget _row(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(children: [
        Expanded(child: Text(label, style: const TextStyle(fontSize: 13))),
        Text(value, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
      ]),
    );
  }

  num _num(dynamic v) {
    if (v is num) return v;
    if (v is String) return num.tryParse(v) ?? 0;
    return 0;
  }
}
