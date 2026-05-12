import 'package:flutter/material.dart';

import '../api.dart';
import '../helpers.dart';
import '../i18n.dart';

class TaxScreen extends StatefulWidget {
  const TaxScreen({super.key});
  @override
  State<TaxScreen> createState() => _TaxScreenState();
}

class _TaxScreenState extends State<TaxScreen> {
  bool _loading = true;
  String? _err;
  Map<String, dynamic>? _data;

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
    try {
      final r = await Api.instance.get('/tax/projection/me');
      setState(() {
        _data = (r is Map && r['data'] is Map)
            ? (r['data'] as Map).cast<String, dynamic>()
            : <String, dynamic>{};
      });
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } catch (e) {
      setState(() => _err = 'Could not load tax projection.');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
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
            : _err != null
                ? ListView(
                    padding: const EdgeInsets.all(20),
                    children: [Text(_err!)],
                  )
                : _body(t),
      ),
    );
  }

  Widget _body(I18n t) {
    final d = _data ?? {};
    final regime = d['regime']?.toString() ?? 'new';
    final annualGross = _num(d['annual_gross']);
    final annualTax = _num(d['annual_tax']);
    final monthlyTds = _num(d['monthly_tds']);
    final taxableIncome = _num(d['taxable_income']);
    final deductions = _num(d['total_deductions']);

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  t.tr('Annual tax (FY)'),
                  style: const TextStyle(
                      fontSize: 12, color: Colors.black54),
                ),
                const SizedBox(height: 4),
                Text(
                  fmtRupees(annualTax),
                  style: const TextStyle(
                      fontSize: 28, fontWeight: FontWeight.w700),
                ),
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
        _row(t.tr('Annual gross'), fmtRupees(annualGross)),
        _row(t.tr('Taxable income'), fmtRupees(taxableIncome)),
        _row(t.tr('Total deductions'), fmtRupees(deductions)),
        const SizedBox(height: 16),
        Text(
          t.tr(
              'Numbers are projections based on your current salary structure and the selected tax regime.'),
          style: const TextStyle(fontSize: 11, color: Colors.black45),
        ),
      ],
    );
  }

  Widget _row(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        children: [
          Expanded(child: Text(label, style: const TextStyle(fontSize: 13))),
          Text(value,
              style: const TextStyle(
                  fontSize: 13, fontWeight: FontWeight.w600)),
        ],
      ),
    );
  }

  num _num(dynamic v) {
    if (v is num) return v;
    if (v is String) return num.tryParse(v) ?? 0;
    return 0;
  }
}
