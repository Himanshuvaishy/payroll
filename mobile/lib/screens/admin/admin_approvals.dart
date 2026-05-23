import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../api.dart';
import '../../theme.dart';

/// Mobile mirror of the web `/admin/approvals` page — one place that
/// lists every pending decision (leaves, late check-ins,
/// reimbursements) with inline Approve / Reject buttons. Reached by
/// tapping the "Approvals queue" tile on the owner home tab.
class AdminApprovalsScreen extends StatefulWidget {
  const AdminApprovalsScreen({super.key});

  @override
  State<AdminApprovalsScreen> createState() => _AdminApprovalsScreenState();
}

class _AdminApprovalsScreenState extends State<AdminApprovalsScreen> {
  bool _loading = true;
  String? _err;
  List<Map<String, dynamic>> _items = const [];
  // Per-row busy flag — keyed by "<kind>-<id>" so tapping one row
  // doesn't grey out the entire screen.
  String? _busyKey;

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
      final r = await Api.instance.get('/approvals');
      final list = ((r as Map<String, dynamic>)['data'] as List)
          .cast<Map<String, dynamic>>();
      setState(() {
        _items = list;
        _loading = false;
      });
    } on ApiException catch (e) {
      setState(() {
        _err = e.message;
        _loading = false;
      });
    }
  }

  Future<void> _actLeave(Map<String, dynamic> item, String action) async {
    final key = 'leave-${item['id']}';
    setState(() => _busyKey = key);
    try {
      await Api.instance
          .post('/leave/requests/${item['id']}/$action', body: {});
      await _load();
    } on ApiException catch (e) {
      _toast(e.message);
    } finally {
      if (mounted) setState(() => _busyKey = null);
    }
  }

  Future<void> _actLate(Map<String, dynamic> item, String decision) async {
    final key = 'late-${item['id']}';
    setState(() => _busyKey = key);
    try {
      await Api.instance.post(
        '/admin/attendance/logs/${item['id']}/review',
        body: {'decision': decision},
      );
      await _load();
    } on ApiException catch (e) {
      _toast(e.message);
    } finally {
      if (mounted) setState(() => _busyKey = null);
    }
  }

  Future<void> _actReimbursement(
      Map<String, dynamic> item, String action) async {
    final key = 'reimb-${item['id']}';

    String? reason;
    if (action == 'reject') {
      reason = await _promptReason();
      if (reason == null || reason.trim().isEmpty) return;
    }

    setState(() => _busyKey = key);
    try {
      await Api.instance.post(
        '/reimbursements/${item['id']}/$action',
        body: reason != null ? {'reason': reason} : {},
      );
      await _load();
    } on ApiException catch (e) {
      _toast(e.message);
    } finally {
      if (mounted) setState(() => _busyKey = null);
    }
  }

  Future<String?> _promptReason() async {
    final ctrl = TextEditingController();
    return showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Reject reason'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          decoration: const InputDecoration(hintText: 'e.g. Missing receipt'),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, null),
              child: const Text('Cancel')),
          ElevatedButton(
              onPressed: () => Navigator.pop(ctx, ctrl.text),
              child: const Text('Reject')),
        ],
      ),
    );
  }

  void _toast(String s) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));
  }

  @override
  Widget build(BuildContext context) {
    final leaves =
        _items.where((i) => i['kind'] == 'leave').toList(growable: false);
    final lateCheckIns = _items
        .where((i) => i['kind'] == 'late_check_in')
        .toList(growable: false);
    final reimbursements = _items
        .where((i) => i['kind'] == 'reimbursement')
        .toList(growable: false);

    return Scaffold(
      backgroundColor: context.pBg,
      appBar: AppBar(
        title: const Text('Approvals queue'),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : _err != null
                ? _errorView()
                : _items.isEmpty
                    ? _emptyView()
                    : ListView(
                        padding: const EdgeInsets.all(16),
                        children: [
                          _summaryStrip(
                            leaves: leaves.length,
                            lateCheckIns: lateCheckIns.length,
                            reimbursements: reimbursements.length,
                          ),
                          const SizedBox(height: 16),
                          if (leaves.isNotEmpty) ...[
                            _sectionHeader('Leave requests', leaves.length),
                            ...leaves.map(_leaveRow),
                            const SizedBox(height: 16),
                          ],
                          if (lateCheckIns.isNotEmpty) ...[
                            _sectionHeader(
                                'Late check-ins', lateCheckIns.length),
                            ...lateCheckIns.map(_lateRow),
                            const SizedBox(height: 16),
                          ],
                          if (reimbursements.isNotEmpty) ...[
                            _sectionHeader(
                                'Reimbursements', reimbursements.length),
                            ...reimbursements.map(_reimbRow),
                            const SizedBox(height: 16),
                          ],
                        ],
                      ),
      ),
    );
  }

  Widget _emptyView() {
    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        const SizedBox(height: 40),
        Container(
          padding: const EdgeInsets.all(24),
          decoration: BoxDecoration(
            color: kEmerald.withValues(alpha: 0.08),
            border: Border.all(color: kEmerald.withValues(alpha: 0.3)),
            borderRadius: BorderRadius.circular(14),
          ),
          child: Column(
            children: [
              const Text('🎉', style: TextStyle(fontSize: 36)),
              const SizedBox(height: 8),
              Text('All caught up — nothing waiting on you.',
                  style: TextStyle(
                      color: kEmeraldDark,
                      fontSize: 14,
                      fontWeight: FontWeight.w600),
                  textAlign: TextAlign.center),
            ],
          ),
        ),
      ],
    );
  }

  Widget _errorView() {
    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        const SizedBox(height: 40),
        Text(_err ?? 'Failed to load.',
            style: const TextStyle(color: kRose),
            textAlign: TextAlign.center),
        const SizedBox(height: 12),
        Center(
            child:
                ElevatedButton(onPressed: _load, child: const Text('Retry'))),
      ],
    );
  }

  Widget _summaryStrip({
    required int leaves,
    required int lateCheckIns,
    required int reimbursements,
  }) {
    final parts = <String>[];
    if (leaves > 0) parts.add('$leaves leave');
    if (lateCheckIns > 0) parts.add('$lateCheckIns late');
    if (reimbursements > 0) parts.add('$reimbursements reimb.');
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: kAmber.withValues(alpha: 0.08),
        border: Border.all(color: kAmber.withValues(alpha: 0.3)),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          const Icon(Icons.pending_actions, color: kAmber, size: 18),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              '${_items.length} pending · ${parts.join(' · ')}',
              style: const TextStyle(
                  color: kAmber, fontSize: 13, fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
  }

  Widget _sectionHeader(String label, int count) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Row(
        children: [
          Text(label,
              style: TextStyle(
                  fontSize: 14, fontWeight: FontWeight.w700, color: context.pText)),
          const SizedBox(width: 6),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
            decoration: BoxDecoration(
              color: kIndigoSoft.withValues(alpha: 0.6),
              borderRadius: BorderRadius.circular(99),
            ),
            child: Text('$count',
                style: const TextStyle(
                    fontSize: 10,
                    color: kIndigo,
                    fontWeight: FontWeight.w700)),
          ),
        ],
      ),
    );
  }

  Widget _rowCard(
      {required Widget primary,
      required Widget detail,
      String? secondary,
      required Widget actions,
      int? hoursPending}) {
    final overdue = hoursPending != null && hoursPending >= 24;
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: context.pCard,
        border: Border.all(
            color: overdue ? kRose.withValues(alpha: 0.4) : context.pBorderSoft),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          primary,
          const SizedBox(height: 4),
          DefaultTextStyle(
            style: TextStyle(color: context.pSubText, fontSize: 11),
            child: detail,
          ),
          if (secondary != null && secondary.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text('"$secondary"',
                style: TextStyle(
                    color: context.pSubText,
                    fontSize: 11,
                    fontStyle: FontStyle.italic)),
          ],
          if (hoursPending != null) ...[
            const SizedBox(height: 4),
            Text(
              overdue
                  ? '⚠ Pending ${hoursPending}h — overdue'
                  : 'Pending ${hoursPending}h',
              style: TextStyle(
                  fontSize: 10,
                  color: overdue ? kRose : context.pMuted,
                  fontWeight:
                      overdue ? FontWeight.w600 : FontWeight.normal),
            ),
          ],
          const SizedBox(height: 8),
          actions,
        ],
      ),
    );
  }

  Widget _leaveRow(Map<String, dynamic> l) {
    final emp = (l['employee'] as Map?) ?? {};
    final name = emp['name']?.toString() ??
        emp['employee_code']?.toString() ?? '—';
    final code = emp['employee_code']?.toString() ?? '';
    final leaveType = (l['leave_type'] as Map?)?['name']?.toString() ?? 'Leave';
    final busy = _busyKey == 'leave-${l['id']}';
    final hours = (l['hours_pending'] as num?)?.toInt();

    return _rowCard(
      hoursPending: hours,
      primary: Row(children: [
        _kindBadge('Leave', kIndigo),
        const SizedBox(width: 6),
        Expanded(
          child: Text(name,
              style: TextStyle(
                  fontWeight: FontWeight.w600, fontSize: 13, color: context.pText),
              overflow: TextOverflow.ellipsis),
        ),
        Text(code,
            style: TextStyle(
                fontSize: 11, fontFamily: 'monospace', color: context.pMuted)),
      ]),
      detail: Wrap(
        spacing: 4,
        children: [
          Text(leaveType),
          const Text('·'),
          Text('${l['start_date']} → ${l['end_date']}'),
          const Text('·'),
          Text('${l['days']} day(s)'),
        ],
      ),
      secondary: l['reason']?.toString(),
      actions: Row(children: [
        Expanded(
          child: OutlinedButton(
            onPressed: busy ? null : () => _actLeave(l, 'approve'),
            style: OutlinedButton.styleFrom(
                foregroundColor: kEmeraldDark,
                side: BorderSide(color: kEmerald.withValues(alpha: 0.5))),
            child: Text(busy ? '…' : 'Approve'),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: OutlinedButton(
            onPressed: busy ? null : () => _actLeave(l, 'reject'),
            style: OutlinedButton.styleFrom(
                foregroundColor: kRoseDark,
                side: BorderSide(color: kRose.withValues(alpha: 0.5))),
            child: Text(busy ? '…' : 'Reject'),
          ),
        ),
      ]),
    );
  }

  Widget _lateRow(Map<String, dynamic> l) {
    final emp = (l['employee'] as Map?) ?? {};
    final name = emp['name']?.toString() ??
        emp['employee_code']?.toString() ?? '—';
    final code = emp['employee_code']?.toString() ?? '';
    final checkInAt = l['check_in_at']?.toString();
    final timeStr = checkInAt != null
        ? DateFormat('h:mm a')
            .format(DateTime.parse(checkInAt).toLocal())
        : '—';
    final busy = _busyKey == 'late-${l['id']}';
    final hours = (l['hours_pending'] as num?)?.toInt();

    return _rowCard(
      hoursPending: hours,
      primary: Row(children: [
        _kindBadge('Late', kAmber),
        const SizedBox(width: 6),
        Expanded(
          child: Text(name,
              style: TextStyle(
                  fontWeight: FontWeight.w600, fontSize: 13, color: context.pText),
              overflow: TextOverflow.ellipsis),
        ),
        Text(code,
            style: TextStyle(
                fontSize: 11, fontFamily: 'monospace', color: context.pMuted)),
      ]),
      detail: Wrap(
        spacing: 4,
        children: [
          Text('${l['work_date']}'),
          const Text('·'),
          Text('Checked in at $timeStr'),
        ],
      ),
      secondary: l['late_reason']?.toString(),
      actions: Wrap(
        spacing: 6,
        runSpacing: 6,
        children: [
          OutlinedButton(
            onPressed: busy ? null : () => _actLate(l, 'approved'),
            style: OutlinedButton.styleFrom(
                foregroundColor: kEmeraldDark,
                side: BorderSide(color: kEmerald.withValues(alpha: 0.5))),
            child: Text(busy ? '…' : 'Approve (count present)'),
          ),
          OutlinedButton(
            onPressed: busy ? null : () => _actLate(l, 'half_day'),
            style: OutlinedButton.styleFrom(
                foregroundColor: kAmber,
                side: BorderSide(color: kAmber.withValues(alpha: 0.5))),
            child: Text(busy ? '…' : 'Half day'),
          ),
          OutlinedButton(
            onPressed: busy ? null : () => _actLate(l, 'absent'),
            style: OutlinedButton.styleFrom(
                foregroundColor: kRoseDark,
                side: BorderSide(color: kRose.withValues(alpha: 0.5))),
            child: Text(busy ? '…' : 'Mark absent'),
          ),
        ],
      ),
    );
  }

  Widget _reimbRow(Map<String, dynamic> r) {
    final emp = (r['employee'] as Map?) ?? {};
    final name = emp['name']?.toString() ??
        emp['employee_code']?.toString() ?? '—';
    final code = emp['employee_code']?.toString() ?? '';
    final busy = _busyKey == 'reimb-${r['id']}';
    final hours = (r['hours_pending'] as num?)?.toInt();
    final amount = r['amount']?.toString() ?? '0';

    return _rowCard(
      hoursPending: hours,
      primary: Row(children: [
        _kindBadge('Reimb.', kEmerald),
        const SizedBox(width: 6),
        Expanded(
          child: Text(name,
              style: TextStyle(
                  fontWeight: FontWeight.w600, fontSize: 13, color: context.pText),
              overflow: TextOverflow.ellipsis),
        ),
        Text(code,
            style: TextStyle(
                fontSize: 11, fontFamily: 'monospace', color: context.pMuted)),
      ]),
      detail: Wrap(
        spacing: 4,
        children: [
          Text('${r['category'] ?? "—"}'),
          const Text('·'),
          Text('Rs $amount'),
          if (r['expense_date'] != null) ...[
            const Text('·'),
            Text('${r['expense_date']}'),
          ],
        ],
      ),
      secondary: r['description']?.toString(),
      actions: Row(children: [
        Expanded(
          child: OutlinedButton(
            onPressed:
                busy ? null : () => _actReimbursement(r, 'approve'),
            style: OutlinedButton.styleFrom(
                foregroundColor: kEmeraldDark,
                side: BorderSide(color: kEmerald.withValues(alpha: 0.5))),
            child: Text(busy ? '…' : 'Approve'),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: OutlinedButton(
            onPressed:
                busy ? null : () => _actReimbursement(r, 'reject'),
            style: OutlinedButton.styleFrom(
                foregroundColor: kRoseDark,
                side: BorderSide(color: kRose.withValues(alpha: 0.5))),
            child: Text(busy ? '…' : 'Reject'),
          ),
        ),
      ]),
    );
  }

  Widget _kindBadge(String label, Color tone) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(99),
      ),
      child: Text(label,
          style: TextStyle(
              color: tone, fontSize: 9, fontWeight: FontWeight.w700)),
    );
  }
}
