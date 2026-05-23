import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../api.dart';
import '../../helpers.dart';
import '../../theme.dart';

class AdminPayRunsScreen extends StatefulWidget {
  const AdminPayRunsScreen({super.key});
  @override
  State<AdminPayRunsScreen> createState() => _AdminPayRunsScreenState();
}

class _AdminPayRunsScreenState extends State<AdminPayRunsScreen> {
  List<Map<String, dynamic>> _runs = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final r = await Api.instance.get('/pay-runs');
      _runs = ((r as Map)['data'] as List).cast<Map<String, dynamic>>();
    } catch (_) {}
    setState(() => _loading = false);
  }

  Future<void> _createRun() async {
    final now = DateTime.now();
    // Default to last calendar month — that's what admins want 95% of the time.
    final firstOfThis = DateTime(now.year, now.month, 1);
    final lastOfPrev = firstOfThis.subtract(const Duration(days: 1));
    final firstOfPrev = DateTime(lastOfPrev.year, lastOfPrev.month, 1);

    final start = await showDatePicker(
      context: context,
      initialDate: firstOfPrev,
      firstDate: DateTime(2020, 1, 1),
      lastDate: DateTime(now.year + 1, 12, 31),
      helpText: 'Period start',
    );
    if (start == null) return;
    if (!mounted) return;
    final end = await showDatePicker(
      context: context,
      initialDate: lastOfPrev,
      firstDate: start,
      lastDate: DateTime(start.year + 1, 12, 31),
      helpText: 'Period end',
    );
    if (end == null) return;

    try {
      await Api.instance.post('/pay-runs', body: {
        'period_start': _fmtDate(start),
        'period_end': _fmtDate(end),
      });
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Pay run created (draft).')),
        );
      }
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  Future<void> _generate(Map<String, dynamic> r) async {
    try {
      await Api.instance.post('/pay-runs/${r['id']}/generate');
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Payslips generated.')),
        );
      }
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  Future<void> _lock(Map<String, dynamic> r) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Lock this pay run?'),
        content: const Text(
            'Once locked, payslips for this period are final and cannot be edited.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Cancel')),
          FilledButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('Lock')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await Api.instance.post('/pay-runs/${r['id']}/lock');
      await _load();
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  String _fmtDate(DateTime d) {
    String two(int n) => n.toString().padLeft(2, '0');
    return '${d.year}-${two(d.month)}-${two(d.day)}';
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _createRun,
        icon: const Icon(Icons.add),
        label: const Text('New pay run'),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          Text('Pay Runs', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 4),
          Text(
              'Monthly payroll cycles. Tap a run to see all payslips. Use the menu (⋮) on each row to generate or lock.',
              style: TextStyle(color: context.pSubText, fontSize: 12)),
          const SizedBox(height: 16),
          if (_loading)
            const Padding(
                padding: EdgeInsets.all(40),
                child: Center(child: CircularProgressIndicator())),
          if (!_loading)
            for (final r in _runs) _runCard(r),
          if (!_loading && _runs.isEmpty)
            Padding(
              padding: EdgeInsets.all(40),
              child: Center(
                  child: Text('No pay runs yet.',
                      style: TextStyle(color: context.pSubText))),
            ),
        ]),
      ),
    );
  }

  Widget _runCard(Map<String, dynamic> r) {
    final start = DateTime.parse(r['period_start'].toString());
    final status = r['status']?.toString() ?? 'draft';
    Color tone = context.pMuted;
    if (status == 'locked') tone = kIndigo;
    if (status == 'paid') tone = kEmerald;
    if (status == 'draft') tone = kAmber;

    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      decoration: BoxDecoration(
        color: context.pCard,
        border: Border.all(color: context.pBorderSoft),
        borderRadius: BorderRadius.circular(12),
      ),
      child: ListTile(
        title: Text(DateFormat('MMMM yyyy').format(start),
            style: TextStyle(
                color: context.pText, fontWeight: FontWeight.w600)),
        subtitle: Text('${r['period_start']} → ${r['period_end']}',
            style: TextStyle(color: context.pMuted, fontSize: 11)),
        trailing: Row(mainAxisSize: MainAxisSize.min, children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
            decoration: BoxDecoration(
                color: tone.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(99)),
            child: Text(status.toUpperCase(),
                style: TextStyle(color: tone, fontSize: 10)),
          ),
          if (status != 'locked' && status != 'paid')
            PopupMenuButton<String>(
              icon: Icon(Icons.more_vert, color: context.pMuted, size: 20),
              onSelected: (v) async {
                if (v == 'generate') await _generate(r);
                if (v == 'lock') await _lock(r);
              },
              itemBuilder: (_) => [
                if (status == 'draft')
                  const PopupMenuItem(
                    value: 'generate',
                    child: Text('Generate payslips'),
                  ),
                const PopupMenuItem(value: 'lock', child: Text('Lock run')),
              ],
            )
          else
            Padding(
              padding: EdgeInsets.only(left: 6),
              child: Icon(Icons.chevron_right, color: context.pMuted),
            ),
        ]),
        onTap: () {
          Navigator.push(context, MaterialPageRoute(
            builder: (_) => _PayRunDetailScreen(run: r),
          ));
        },
      ),
    );
  }
}

class _PayRunDetailScreen extends StatefulWidget {
  const _PayRunDetailScreen({required this.run});
  final Map<String, dynamic> run;
  @override
  State<_PayRunDetailScreen> createState() => _PayRunDetailScreenState();
}

class _PayRunDetailScreenState extends State<_PayRunDetailScreen> {
  List<Map<String, dynamic>> _slips = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final r = await Api.instance
          .get('/payslips?pay_run_id=${widget.run['id']}');
      _slips = ((r as Map)['data'] as List).cast<Map<String, dynamic>>();
    } catch (_) {}
    setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) {
    final start = DateTime.parse(widget.run['period_start'].toString());
    final totalNet = _slips.fold<num>(
        0, (s, p) => s + (num.tryParse(p['net'].toString()) ?? 0));
    final totalGross = _slips.fold<num>(
        0, (s, p) => s + (num.tryParse(p['gross'].toString()) ?? 0));

    return Scaffold(
      backgroundColor: context.pBg,
      appBar: AppBar(
        title: Text(DateFormat('MMMM yyyy').format(start)),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : ListView(padding: const EdgeInsets.all(16), children: [
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                    color: context.pCard,
                    border: Border.all(color: context.pBorderSoft),
                    borderRadius: BorderRadius.circular(12)),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('TOTAL NET PAYOUT',
                      style: TextStyle(
                          color: context.pMuted,
                          fontSize: 10,
                          letterSpacing: 1.2)),
                  const SizedBox(height: 6),
                  Text(fmtRupees(totalNet),
                      style: const TextStyle(
                          color: kEmeraldDark,
                          fontSize: 28,
                          fontWeight: FontWeight.w700)),
                  Text(
                      '${_slips.length} payslip(s) · gross ${fmtRupees(totalGross)}',
                      style: TextStyle(color: context.pMuted, fontSize: 11)),
                ]),
              ),
              const SizedBox(height: 16),
              Text('PAYSLIPS',
                  style: TextStyle(
                      color: context.pMuted, fontSize: 10, letterSpacing: 1.2)),
              const SizedBox(height: 8),
              for (final p in _slips) _slipRow(p),
            ]),
    );
  }

  Widget _slipRow(Map<String, dynamic> p) {
    final emp = p['employee'] as Map<String, dynamic>?;
    final code = emp?['employee_code']?.toString() ?? '';
    final net = num.tryParse(p['net'].toString()) ?? 0;
    return Container(
      margin: const EdgeInsets.only(bottom: 6),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
          color: context.pCard,
          border: Border.all(color: context.pBorderSoft),
          borderRadius: BorderRadius.circular(10)),
      child: Row(children: [
        Expanded(
            child: Text(code,
                style: TextStyle(
                    color: context.pText, fontFamily: 'monospace', fontSize: 13))),
        Text(fmtRupees(net),
            style: const TextStyle(
                color: kEmeraldDark, fontWeight: FontWeight.w600)),
      ]),
    );
  }
}
