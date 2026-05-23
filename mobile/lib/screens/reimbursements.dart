import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api.dart';
import '../auth.dart';
import '../theme.dart';
import 'admin/admin_reimbursement_types.dart';
import 'admin/admin_finance_contacts.dart';

class ReimbursementsScreen extends StatefulWidget {
  const ReimbursementsScreen({super.key});
  @override
  State<ReimbursementsScreen> createState() => _ReimbursementsScreenState();
}

class _ReimbursementsScreenState extends State<ReimbursementsScreen> {
  // Shared
  List<Map<String, dynamic>> _types = [];
  Map<String, dynamic>? _summary;
  bool _loading = true;
  String? _err;

  // Employee view
  List<Map<String, dynamic>> _myClaims = [];

  // Admin view
  List<Map<String, dynamic>> _rollups = [];
  final Map<int, List<Map<String, dynamic>>?> _expandedClaims = {};
  final Set<int> _expanded = {};

  @override
  void initState() {
    super.initState();
    _bootstrap();
  }

  Future<void> _bootstrap() async {
    setState(() {
      _loading = true;
      _err = null;
    });
    try {
      final isAdmin = Auth.instance.me?.isAdmin == true;
      final results = await Future.wait([
        Api.instance.get('/reimbursement-types?active_only=true'),
        Api.instance.get(isAdmin ? '/reimbursements/summary' : '/reimbursements/summary?mine=true'),
        if (isAdmin)
          Api.instance.get('/reimbursements/by-employee')
        else
          Api.instance.get('/reimbursements?mine=true'),
      ]);
      _types = ((results[0] as Map)['data'] as List).cast<Map<String, dynamic>>();
      _summary = Map<String, dynamic>.from((results[1] as Map)['data'] as Map);
      if (isAdmin) {
        _rollups = ((results[2] as Map)['data'] as List).cast<Map<String, dynamic>>();
      } else {
        _myClaims = ((results[2] as Map)['data'] as List).cast<Map<String, dynamic>>();
      }
      setState(() => _loading = false);
    } on ApiException catch (e) {
      setState(() {
        _err = e.message;
        _loading = false;
      });
    }
  }

  Future<void> _openCreate() async {
    if (_types.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No reimbursement types configured yet.')),
      );
      return;
    }
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _CreateClaimSheet(types: _types),
    );
    if (ok == true) await _bootstrap();
  }

  Future<void> _loadEmployeeClaims(int employeeId) async {
    setState(() {
      _expanded.add(employeeId);
      _expandedClaims[employeeId] = null;
    });
    try {
      final r = await Api.instance.get('/reimbursements?employee_id=$employeeId');
      final list = ((r as Map)['data'] as List).cast<Map<String, dynamic>>();
      setState(() => _expandedClaims[employeeId] = list);
    } on ApiException catch (_) {
      setState(() => _expandedClaims[employeeId] = []);
    }
  }

  void _toggleEmployee(int employeeId) {
    if (_expanded.contains(employeeId)) {
      setState(() {
        _expanded.remove(employeeId);
        _expandedClaims.remove(employeeId);
      });
    } else {
      _loadEmployeeClaims(employeeId);
    }
  }

  Future<void> _doAction(int claimId, String action, {String? reason}) async {
    setState(() => _loading = true);
    try {
      await Api.instance.post(
        '/reimbursements/$claimId/$action',
        body: reason != null ? {'reason': reason} : {},
      );
      // Refresh top-level data AND any currently-expanded employee's claims
      final reloads = <Future<void>>[_bootstrap()];
      for (final empId in _expanded.toList()) {
        reloads.add(_loadEmployeeClaims(empId));
      }
      await Future.wait(reloads);
    } on ApiException catch (e) {
      setState(() {
        _err = e.message;
        _loading = false;
      });
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Action failed: ${e.message}')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = Auth.instance.me;
    final isAdmin = me?.isAdmin == true;

    return Scaffold(
      backgroundColor: context.pBg,
      appBar: AppBar(
        title: const Text('Reimbursements'),
        actions: [
          if (isAdmin)
            PopupMenuButton<String>(
              icon: const Icon(Icons.settings_outlined),
              onSelected: (v) async {
                if (v == 'types') {
                  await Navigator.push(context, MaterialPageRoute(
                    builder: (_) => const AdminReimbursementTypesScreen(),
                  ));
                  await _bootstrap();
                } else if (v == 'finance') {
                  await Navigator.push(context, MaterialPageRoute(
                    builder: (_) => const AdminFinanceContactsScreen(),
                  ));
                }
              },
              itemBuilder: (_) => const [
                PopupMenuItem(value: 'types', child: Text('Manage types')),
                PopupMenuItem(value: 'finance', child: Text('Finance contacts')),
              ],
            ),
        ],
      ),
      floatingActionButton: isAdmin
          ? null
          : FloatingActionButton.extended(
              backgroundColor: kIndigo,
              onPressed: _openCreate,
              icon: const Icon(Icons.add, color: Colors.white),
              label: const Text('New claim', style: TextStyle(color: Colors.white)),
            ),
      body: RefreshIndicator(
        onRefresh: _bootstrap,
        child: _loading && _summary == null
            ? const Center(child: CircularProgressIndicator())
            : _err != null
                ? _errorState()
                : ListView(
                    padding: const EdgeInsets.fromLTRB(12, 12, 12, 96),
                    children: [
                      _SummaryCards(summary: _summary),
                      const SizedBox(height: 14),
                      if (isAdmin)
                        ..._buildAdminBody()
                      else
                        ..._buildEmployeeBody(),
                    ],
                  ),
      ),
    );
  }

  Widget _errorState() {
    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        const SizedBox(height: 80),
        Center(child: Text(_err ?? 'Failed to load', style: const TextStyle(color: kRoseDark))),
        const SizedBox(height: 12),
        Center(child: OutlinedButton(onPressed: _bootstrap, child: const Text('Retry'))),
      ],
    );
  }

  // ---------------- Admin (by-employee) ----------------
  List<Widget> _buildAdminBody() {
    if (_rollups.isEmpty) {
      return [
        Padding(
          padding: EdgeInsets.symmetric(vertical: 40),
          child: Center(child: Text('No claims submitted yet.', style: TextStyle(color: context.pSubText))),
        ),
      ];
    }
    return [
      Padding(
        padding: EdgeInsets.only(left: 4, bottom: 8),
        child: Text('By employee',
            style: TextStyle(color: context.pSubText, fontSize: 12, fontWeight: FontWeight.w600)),
      ),
      ..._rollups.map(_rollupCard),
    ];
  }

  Widget _rollupCard(Map<String, dynamic> r) {
    final empId = r['employee_id'] as int;
    final name = (r['employee_name'] as String?) ?? '—';
    final code = (r['employee_code'] as String?) ?? '';
    final totalCount = (r['total_count'] as int?) ?? 0;
    final totalAmt = (r['total_amount']?.toString()) ?? '0';
    final isOpen = _expanded.contains(empId);
    final claims = _expandedClaims[empId];

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      decoration: BoxDecoration(
        color: context.pCard,
        border: Border.all(color: context.pBorderSoft),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          InkWell(
            onTap: () => _toggleEmployee(empId),
            borderRadius: BorderRadius.circular(14),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(children: [
                    Icon(isOpen ? Icons.keyboard_arrow_down : Icons.keyboard_arrow_right,
                        size: 20, color: context.pMuted),
                    const SizedBox(width: 4),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(name,
                              style: TextStyle(
                                  color: context.pText, fontSize: 15, fontWeight: FontWeight.w600)),
                          if (code.isNotEmpty)
                            Text(code,
                                style: TextStyle(
                                    color: context.pSubText, fontSize: 11, fontFamily: 'monospace')),
                        ],
                      ),
                    ),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Text('₹${_inr(totalAmt)}',
                            style: TextStyle(
                                color: context.pText, fontSize: 16, fontWeight: FontWeight.w700)),
                        Text('$totalCount claim${totalCount == 1 ? '' : 's'}',
                            style: TextStyle(color: context.pMuted, fontSize: 11)),
                      ],
                    ),
                  ]),
                  const SizedBox(height: 8),
                  _RollupChips(r: r),
                  const SizedBox(height: 4),
                  Text('Last claim: ${_formatDate(r['last_claim_at'] as String?)}',
                      style: TextStyle(color: context.pMuted, fontSize: 11)),
                ],
              ),
            ),
          ),
          if (isOpen) ...[
            Divider(height: 1, color: context.pBorderSoft),
            Padding(
              padding: const EdgeInsets.all(12),
              child: claims == null
                  ? Padding(
                      padding: EdgeInsets.symmetric(vertical: 8),
                      child: Text('Loading claims…',
                          style: TextStyle(color: context.pMuted, fontSize: 12)),
                    )
                  : claims.isEmpty
                      ? Text('No claims to show.',
                          style: TextStyle(color: context.pMuted, fontSize: 12))
                      : Column(
                          children: claims
                              .map((c) => _claimDetailCard(c, adminActions: true))
                              .toList(),
                        ),
            ),
          ],
        ],
      ),
    );
  }

  // ---------------- Employee view ----------------
  List<Widget> _buildEmployeeBody() {
    if (_myClaims.isEmpty) {
      return [
        Padding(
          padding: EdgeInsets.symmetric(vertical: 40),
          child: Center(
              child: Text('You haven\'t filed any claim yet.\nTap "New claim" below to start.',
                  textAlign: TextAlign.center, style: TextStyle(color: context.pSubText))),
        ),
      ];
    }
    return [
      Padding(
        padding: EdgeInsets.only(left: 4, bottom: 8),
        child: Text('Past requests',
            style: TextStyle(color: context.pSubText, fontSize: 12, fontWeight: FontWeight.w600)),
      ),
      ..._myClaims.map((c) => _claimDetailCard(c, adminActions: false)),
    ];
  }

  // ---------------- Per-claim detail card ----------------
  Widget _claimDetailCard(Map<String, dynamic> c, {required bool adminActions}) {
    final status = (c['status'] as String?) ?? 'pending';
    final amount = (c['amount']?.toString()) ?? '0';
    final type = c['reimbursement_type'] as Map<String, dynamic>?;
    final typeName = (type?['name'] as String?) ?? (c['category'] as String?) ?? '—';
    final typeCode = type?['code'] as String?;
    final desc = c['description'] as String?;
    final expenseDate = c['expense_date'] as String?;
    final insertedAt = c['inserted_at'] as String?;
    final details = c['details'] as Map<String, dynamic>?;
    final attachments =
        ((c['attachments'] as List?) ?? []).cast<Map<String, dynamic>>();
    final rejectReason = c['reject_reason'] as String?;
    final sharedAt = c['shared_with_finance_at'] as String?;
    final sharedPhones = ((c['shared_with_finance_phones'] as List?) ?? []);

    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: context.pCard,
        border: Border.all(color: context.pBorderSoft),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Header: type + status + amount
          Row(children: [
            Expanded(
              child: Wrap(
                spacing: 8,
                runSpacing: 4,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(typeName,
                      style: TextStyle(
                          color: context.pText, fontSize: 14, fontWeight: FontWeight.w600)),
                  _StatusPill(status: status),
                  Text(_formatDate(expenseDate ?? insertedAt),
                      style: TextStyle(color: context.pMuted, fontSize: 11)),
                ],
              ),
            ),
            Text('₹${_inr(amount)}',
                style: TextStyle(
                    color: context.pText, fontSize: 15, fontWeight: FontWeight.w700)),
          ]),
          if (desc != null && desc.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(desc, style: TextStyle(color: context.pSubText, fontSize: 12)),
          ],
          if (details != null && details.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: _TypeDetails(typeCode: typeCode, details: details),
            ),
          if (status == 'rejected' && rejectReason != null && rejectReason.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text('Rejected: $rejectReason',
                  style: const TextStyle(color: kRoseDark, fontSize: 11)),
            ),
          if (sharedAt != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                '📤 Forwarded to finance${sharedPhones.length > 1 ? ' (${sharedPhones.length} contacts)' : ''} · ${_formatDate(sharedAt)}',
                style: const TextStyle(color: kEmeraldDark, fontSize: 11),
              ),
            ),
          if (attachments.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Wrap(
                spacing: 6,
                runSpacing: 4,
                children: attachments.map(_attachmentChip).toList(),
              ),
            ),
          if (adminActions) _adminActionRow(c, status),
        ],
      ),
    );
  }

  Widget _attachmentChip(Map<String, dynamic> a) {
    final title = (a['title'] as String?) ?? 'attachment';
    final path = (a['path'] as String?) ?? '';
    final url = path.startsWith('http') ? path : 'https://payroll.amigo.gg$path';
    return InkWell(
      onTap: () => launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: const Color(0xFFF1F5F9),
          border: Border.all(color: context.pBorderSoft),
          borderRadius: BorderRadius.circular(6),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(Icons.attach_file, size: 12, color: context.pSubText),
          const SizedBox(width: 4),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 140),
            child: Text(title,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(color: context.pSubText, fontSize: 11)),
          ),
        ]),
      ),
    );
  }

  Widget _adminActionRow(Map<String, dynamic> c, String status) {
    final id = c['id'] as int;
    if (status == 'pending') {
      return Padding(
        padding: const EdgeInsets.only(top: 10),
        child: Row(children: [
          Expanded(
            child: OutlinedButton(
              onPressed: () => _promptReject(id),
              style: OutlinedButton.styleFrom(
                foregroundColor: kRoseDark,
                side: const BorderSide(color: kRose),
              ),
              child: const Text('Reject'),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: ElevatedButton(
              onPressed: () => _doAction(id, 'approve'),
              style: ElevatedButton.styleFrom(backgroundColor: kEmerald),
              child: const Text('Approve'),
            ),
          ),
        ]),
      );
    }
    if (status == 'approved') {
      return Padding(
        padding: const EdgeInsets.only(top: 10),
        child: SizedBox(
          width: double.infinity,
          child: ElevatedButton.icon(
            onPressed: () => _doAction(id, 'pay'),
            icon: const Icon(Icons.payments_outlined, size: 18),
            label: const Text('Mark paid'),
          ),
        ),
      );
    }
    return const SizedBox.shrink();
  }

  Future<void> _promptReject(int claimId) async {
    final ctrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Reject claim'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          decoration: const InputDecoration(labelText: 'Reason (shown to employee)'),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(backgroundColor: kRose),
            child: const Text('Reject'),
          ),
        ],
      ),
    );
    if (ok == true) {
      await _doAction(claimId, 'reject', reason: ctrl.text.trim());
    }
  }

  // ---------------- Helpers ----------------
  String _formatDate(String? iso) {
    if (iso == null) return '—';
    try {
      final dt = DateTime.parse(iso).toLocal();
      return DateFormat('d MMM yyyy').format(dt);
    } catch (_) {
      return iso;
    }
  }
}

String _inr(dynamic n) {
  final v = double.tryParse(n.toString()) ?? 0;
  // en-IN style: 1,23,456.78
  return NumberFormat.decimalPattern('en_IN').format(v);
}

// ---------------- Summary cards ----------------
class _SummaryCards extends StatelessWidget {
  const _SummaryCards({required this.summary});
  final Map<String, dynamic>? summary;

  @override
  Widget build(BuildContext context) {
    Map<String, dynamic> bucket(String k) {
      final m = summary?[k];
      if (m is Map<String, dynamic>) return m;
      return const {'count': 0, 'amount': '0'};
    }

    final cards = [
      _SummaryCard(label: 'Pending', bg: kAmber.withValues(alpha: 0.18), fg: kAmberDark, b: bucket('pending')),
      _SummaryCard(label: 'Approved', bg: kEmerald.withValues(alpha: 0.16), fg: kEmeraldDark, b: bucket('approved')),
      _SummaryCard(label: 'Paid', bg: kIndigo.withValues(alpha: 0.14), fg: kIndigo, b: bucket('paid')),
      _SummaryCard(label: 'Rejected', bg: kRose.withValues(alpha: 0.14), fg: kRoseDark, b: bucket('rejected')),
    ];
    return Row(
      children: [
        for (var i = 0; i < cards.length; i++) ...[
          Expanded(child: cards[i]),
          if (i < cards.length - 1) const SizedBox(width: 8),
        ],
      ],
    );
  }
}

class _SummaryCard extends StatelessWidget {
  const _SummaryCard(
      {required this.label, required this.bg, required this.fg, required this.b});
  final String label;
  final Color bg;
  final Color fg;
  final Map<String, dynamic> b;

  @override
  Widget build(BuildContext context) {
    final count = (b['count'] as int?) ?? 0;
    final amount = (b['amount']?.toString()) ?? '0';
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label.toUpperCase(),
              style: TextStyle(
                  color: fg, fontSize: 10, fontWeight: FontWeight.w700, letterSpacing: 0.8)),
          const SizedBox(height: 4),
          Text('$count',
              style: TextStyle(color: fg, fontSize: 20, fontWeight: FontWeight.w800)),
          Text('₹${_inr(amount)}', style: TextStyle(color: fg, fontSize: 11)),
        ],
      ),
    );
  }
}

class _StatusPill extends StatelessWidget {
  const _StatusPill({required this.status});
  final String status;
  @override
  Widget build(BuildContext context) {
    final palette = _palette();
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration:
          BoxDecoration(color: palette.bg, borderRadius: BorderRadius.circular(99)),
      child: Text(status.toUpperCase(),
          style: TextStyle(
              color: palette.fg, fontSize: 9, fontWeight: FontWeight.w700, letterSpacing: 0.8)),
    );
  }

  ({Color bg, Color fg}) _palette() {
    switch (status) {
      case 'approved':
        return (bg: kEmerald.withValues(alpha: 0.14), fg: kEmeraldDark);
      case 'rejected':
        return (bg: kRose.withValues(alpha: 0.14), fg: kRoseDark);
      case 'paid':
        return (bg: kIndigo.withValues(alpha: 0.14), fg: kIndigo);
      default:
        return (bg: kAmber.withValues(alpha: 0.18), fg: kAmberDark);
    }
  }
}

class _RollupChips extends StatelessWidget {
  const _RollupChips({required this.r});
  final Map<String, dynamic> r;
  @override
  Widget build(BuildContext context) {
    final entries = [
      ('pending', 'Pending', kAmber.withValues(alpha: 0.16), kAmberDark),
      ('approved', 'Approved', kEmerald.withValues(alpha: 0.14), kEmeraldDark),
      ('paid', 'Paid', kIndigo.withValues(alpha: 0.14), kIndigo),
      ('rejected', 'Rejected', kRose.withValues(alpha: 0.14), kRoseDark),
    ];
    final chips = <Widget>[];
    for (final (key, label, bg, fg) in entries) {
      final count = (r['${key}_count'] as int?) ?? 0;
      if (count == 0) continue;
      final amount = (r['${key}_amount']?.toString()) ?? '0';
      chips.add(Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(99)),
        child: Text('$count $label · ₹${_inr(amount)}',
            style: TextStyle(color: fg, fontSize: 10, fontWeight: FontWeight.w600)),
      ));
    }
    if (chips.isEmpty) {
      return Text('—', style: TextStyle(color: context.pMuted, fontSize: 11));
    }
    return Wrap(spacing: 6, runSpacing: 4, children: chips);
  }
}

// ---------------- Per-type details ----------------
class _TypeDetails extends StatelessWidget {
  const _TypeDetails({required this.typeCode, required this.details});
  final String? typeCode;
  final Map<String, dynamic> details;

  bool _has(String k) {
    final v = details[k];
    return v != null && v != '' && v != false;
  }

  @override
  Widget build(BuildContext context) {
    final children = <Widget>[];

    switch (typeCode) {
      case 'travel':
        if (_has('from')) children.add(_locChip(details['from'].toString()));
        if (_has('from') && _has('to'))
          children.add(Icon(Icons.arrow_forward, size: 14, color: context.pMuted));
        if (_has('to')) children.add(_locChip(details['to'].toString()));
        if (_has('mode')) children.add(_pill('🚕 ${details['mode']}', kIndigo));
        if (_has('travel_date'))
          children.add(_pill('📅 ${_formatDate(details['travel_date'])}', context.pMuted));
        if (_has('round_trip')) {
          final isRound = details['round_trip'] == true;
          children.add(_pill(isRound ? '↔ Round trip' : '→ One way',
              isRound ? kEmeraldDark : context.pMuted));
        }
        break;

      case 'food':
        if (_has('meal_type')) children.add(_pill('🍽 ${details['meal_type']}', kIndigo));
        if (_has('people')) children.add(_pill('👥 ${details['people']}', context.pMuted));
        if (_has('restaurant'))
          children.add(_textRun(context, '@ ${details['restaurant']}'));
        break;

      case 'fuel':
        if (_has('vehicle_type'))
          children.add(_pill('🚗 ${details['vehicle_type']}', kIndigo));
        if (_has('fuel_type')) children.add(_pill('⛽ ${details['fuel_type']}', context.pMuted));
        if (_has('distance_km'))
          children.add(_pill('📏 ${details['distance_km']} km', context.pMuted));
        break;

      case 'hotel':
        if (_has('hotel_name'))
          children.add(_pill('🏨 ${details['hotel_name']}', kIndigo));
        if (_has('city')) children.add(_pill('📍 ${details['city']}', context.pMuted));
        if (_has('purpose')) children.add(_pill(details['purpose'].toString(), context.pMuted));
        break;

      case 'medical':
        if (_has('nature')) children.add(_pill('🩺 ${details['nature']}', kIndigo));
        if (_has('provider'))
          children.add(_textRun(context, '@ ${details['provider']}'));
        break;

      case 'telephone':
        if (_has('billing_month'))
          children.add(_pill('📅 ${_formatDate(details['billing_month'])}', kIndigo));
        if (_has('provider')) children.add(_pill('📞 ${details['provider']}', context.pMuted));
        if (_has('plan')) children.add(_pill(details['plan'].toString(), context.pMuted));
        break;

      case 'other':
        if (_has('purpose')) {
          return Container(
            padding: const EdgeInsets.fromLTRB(10, 6, 10, 6),
            decoration: BoxDecoration(
              color: const Color(0xFFF1F5F9),
              borderRadius: BorderRadius.circular(8),
              border: Border(left: BorderSide(color: context.pBorder, width: 3)),
            ),
            child: Text('"${details['purpose']}"',
                style: TextStyle(
                    color: context.pSubText, fontSize: 12, fontStyle: FontStyle.italic)),
          );
        }
        break;

      default:
        details.forEach((k, v) {
          if (v == null || v == '') return;
          children.add(Text('${_humanize(k)}: $v',
              style: TextStyle(color: context.pSubText, fontSize: 11)));
        });
    }

    if (children.isEmpty) return const SizedBox.shrink();
    return Wrap(
      spacing: 6,
      runSpacing: 4,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: children,
    );
  }

  Widget _locChip(String s) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: kIndigo.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(6),
        ),
        child: Text(s,
            style: const TextStyle(
                color: kIndigo, fontSize: 12, fontWeight: FontWeight.w600)),
      );

  Widget _pill(String s, Color fg) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: fg.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(99),
        ),
        child: Text(s,
            style: TextStyle(color: fg, fontSize: 11, fontWeight: FontWeight.w600)),
      );

  // Takes context as a parameter so the muted text colour follows
  // the active ThemeMode. Earlier this used `kSubText` which was a
  // compile-time slate-600 — invisible in dark mode.
  Widget _textRun(BuildContext context, String s) =>
      Text(s, style: TextStyle(color: context.pSubText, fontSize: 12));

  String _humanize(String k) {
    return k.replaceAll('_', ' ').split(' ').map((p) {
      if (p.isEmpty) return p;
      return p[0].toUpperCase() + p.substring(1);
    }).join(' ');
  }

  String _formatDate(dynamic raw) {
    if (raw == null) return '';
    try {
      final s = raw.toString();
      // billing_month is YYYY-MM, others are YYYY-MM-DD or ISO
      if (s.length == 7) {
        return DateFormat('MMM yyyy').format(DateTime.parse('$s-01'));
      }
      return DateFormat('d MMM yyyy').format(DateTime.parse(s).toLocal());
    } catch (_) {
      return raw.toString();
    }
  }
}

// ---------------- Create-claim sheet ----------------
class _CreateClaimSheet extends StatefulWidget {
  const _CreateClaimSheet({required this.types});
  final List<Map<String, dynamic>> types;

  @override
  State<_CreateClaimSheet> createState() => _CreateClaimSheetState();
}

class _CreateClaimSheetState extends State<_CreateClaimSheet> {
  Map<String, dynamic>? _selectedType;
  DateTime _expenseDate = DateTime.now();
  final _amountCtrl = TextEditingController();
  final _descCtrl = TextEditingController();
  final Map<String, dynamic> _details = {};
  final List<File> _files = [];
  bool _busy = false;
  String? _err;

  static const _maxBytes = 5 * 1024 * 1024;

  @override
  void initState() {
    super.initState();
    if (widget.types.isNotEmpty) _selectedType = widget.types.first;
  }

  Future<void> _pickFiles() async {
    final result = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['jpg', 'jpeg', 'png', 'webp', 'pdf'],
      allowMultiple: true,
    );
    if (result == null) return;
    for (final p in result.paths.whereType<String>()) {
      final f = File(p);
      if (f.lengthSync() > _maxBytes) {
        setState(() => _err = 'Each file must be 5 MB or smaller.');
        continue;
      }
      setState(() => _files.add(f));
    }
  }

  void _removeFile(int i) => setState(() => _files.removeAt(i));

  Future<void> _pickDate() async {
    final d = await showDatePicker(
      context: context,
      initialDate: _expenseDate,
      firstDate: DateTime(2020),
      lastDate: DateTime.now(),
    );
    if (d != null) setState(() => _expenseDate = d);
  }

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _err = null;
    });
    try {
      if (_selectedType == null) throw 'Please pick a type.';
      final amt = double.tryParse(_amountCtrl.text.trim());
      if (amt == null || amt <= 0) throw 'Enter a valid amount.';
      if (_files.isEmpty) throw 'Attach at least one supporting receipt.';

      // Validate required sub-fields client-side
      for (final f in _subFieldsFor(_selectedType!['code'] as String? ?? '')) {
        if (f.required && (_details[f.key] == null || _details[f.key].toString().isEmpty)) {
          throw '${f.label} is required.';
        }
      }

      final cleanDetails = <String, dynamic>{};
      _details.forEach((k, v) {
        if (v == null) return;
        if (v is String && v.isEmpty) return;
        cleanDetails[k] = v;
      });

      final iso =
          '${_expenseDate.year.toString().padLeft(4, '0')}-${_expenseDate.month.toString().padLeft(2, '0')}-${_expenseDate.day.toString().padLeft(2, '0')}';

      await Api.instance.uploadMany(
        '/reimbursements',
        files: _files,
        fileField: 'attachments[]',
        fields: {
          'reimbursement_type_id': _selectedType!['id'].toString(),
          'expense_date': iso,
          'amount': _amountCtrl.text.trim(),
          if (_descCtrl.text.trim().isNotEmpty) 'description': _descCtrl.text.trim(),
          'details': jsonEncodeMap(cleanDetails),
        },
      );
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      setState(() => _err = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    final subFields = _subFieldsFor(_selectedType?['code'] as String? ?? '');
    final showDesc = _selectedType?['code'] != 'other';

    return Padding(
      padding: EdgeInsets.only(bottom: media.viewInsets.bottom),
      child: Container(
        constraints: BoxConstraints(maxHeight: media.size.height * 0.92),
        decoration: BoxDecoration(
          color: context.pCard,
          borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const SizedBox(height: 8),
            Container(
              width: 36,
              height: 4,
              decoration: BoxDecoration(
                color: context.pBorder,
                borderRadius: BorderRadius.circular(99),
              ),
            ),
            const SizedBox(height: 8),
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Claim a reimbursement',
                      style: TextStyle(
                          color: context.pText, fontSize: 18, fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 14),
                    DropdownButtonFormField<Map<String, dynamic>>(
                      value: _selectedType,
                      decoration: const InputDecoration(
                        labelText: 'Type of reimbursement *',
                      ),
                      items: widget.types
                          .map((t) => DropdownMenuItem(
                                value: t,
                                child: Text(t['name'] as String? ?? '—'),
                              ))
                          .toList(),
                      onChanged: (v) => setState(() {
                        _selectedType = v;
                        _details.clear();
                      }),
                    ),
                    const SizedBox(height: 12),
                    InkWell(
                      onTap: _pickDate,
                      child: InputDecorator(
                        decoration: const InputDecoration(
                          labelText: 'Expense date *',
                          suffixIcon: Icon(Icons.calendar_today_outlined, size: 18),
                        ),
                        child: Text(DateFormat('d MMM yyyy').format(_expenseDate)),
                      ),
                    ),
                    if (subFields.isNotEmpty) ...[
                      const SizedBox(height: 16),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: kIndigo.withValues(alpha: 0.06),
                          border:
                              Border.all(color: kIndigo.withValues(alpha: 0.25)),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text('Tell us more about this expense',
                                style: TextStyle(
                                    color: kIndigo,
                                    fontSize: 11,
                                    fontWeight: FontWeight.w700)),
                            const SizedBox(height: 8),
                            ...subFields.map((f) => Padding(
                                  padding: const EdgeInsets.only(bottom: 10),
                                  child: _subFieldWidget(f),
                                )),
                          ],
                        ),
                      ),
                    ],
                    if (showDesc) ...[
                      const SizedBox(height: 12),
                      TextField(
                        controller: _descCtrl,
                        maxLines: 3,
                        decoration:
                            const InputDecoration(labelText: 'Description (optional)'),
                      ),
                    ],
                    const SizedBox(height: 12),
                    TextField(
                      controller: _amountCtrl,
                      keyboardType:
                          const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(
                          labelText: 'Amount (₹) *', hintText: '0'),
                    ),
                    const SizedBox(height: 12),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        border: Border.all(
                            color: kIndigo.withValues(alpha: 0.4),
                            style: BorderStyle.solid),
                        borderRadius: BorderRadius.circular(10),
                        color: kIndigo.withValues(alpha: 0.04),
                      ),
                      child: Column(children: [
                        InkWell(
                          onTap: _pickFiles,
                          child: const Padding(
                            padding: EdgeInsets.symmetric(vertical: 8),
                            child: Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  Icon(Icons.upload_file, color: kIndigo, size: 18),
                                  SizedBox(width: 8),
                                  Text('Choose file(s)…',
                                      style: TextStyle(
                                          color: kIndigo,
                                          fontWeight: FontWeight.w600)),
                                ]),
                          ),
                        ),
                        if (_files.isNotEmpty) ...[
                          const SizedBox(height: 4),
                          ..._files.asMap().entries.map((e) => Padding(
                                padding: const EdgeInsets.symmetric(vertical: 2),
                                child: Row(children: [
                                  Expanded(
                                    child: Text(
                                      e.value.path.split(Platform.pathSeparator).last,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(fontSize: 12),
                                    ),
                                  ),
                                  Text(
                                      '${(e.value.lengthSync() / 1024).toStringAsFixed(0)} KB',
                                      style: TextStyle(
                                          fontSize: 11, color: context.pMuted)),
                                  IconButton(
                                    icon: Icon(Icons.close,
                                        size: 16, color: context.pMuted),
                                    onPressed: () => _removeFile(e.key),
                                  ),
                                ]),
                              )),
                        ],
                      ]),
                    ),
                    const SizedBox(height: 6),
                    Text('Receipts up to 5 MB each (JPG, PNG, WEBP, PDF)',
                        style: TextStyle(color: context.pMuted, fontSize: 11)),
                    if (_err != null) ...[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                            color: kRose.withValues(alpha: 0.1),
                            border: Border.all(color: kRose.withValues(alpha: 0.4)),
                            borderRadius: BorderRadius.circular(10)),
                        child: Text(_err!,
                            style: const TextStyle(color: kRoseDark, fontSize: 12)),
                      ),
                    ],
                    const SizedBox(height: 18),
                    Row(children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed:
                              _busy ? null : () => Navigator.pop(context, false),
                          child: const Text('Cancel'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: ElevatedButton(
                          onPressed: _busy ? null : _submit,
                          child: Text(_busy ? 'Submitting…' : 'Request reimbursement'),
                        ),
                      ),
                    ]),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _subFieldWidget(_SubField f) {
    switch (f.kind) {
      case _SubFieldKind.select:
        return DropdownButtonFormField<String>(
          value: _details[f.key] as String?,
          decoration:
              InputDecoration(labelText: f.required ? '${f.label} *' : f.label),
          items: f.options!
              .map((o) => DropdownMenuItem(value: o, child: Text(o)))
              .toList(),
          onChanged: (v) => setState(() => _details[f.key] = v),
        );
      case _SubFieldKind.text:
        return TextField(
          decoration: InputDecoration(
              labelText: f.required ? '${f.label} *' : f.label, hintText: f.placeholder),
          onChanged: (v) => _details[f.key] = v,
        );
      case _SubFieldKind.number:
        return TextField(
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration:
              InputDecoration(labelText: f.required ? '${f.label} *' : f.label),
          onChanged: (v) => _details[f.key] = v,
        );
      case _SubFieldKind.date:
        return InkWell(
          onTap: () async {
            final v = _details[f.key] as String?;
            final initial = v != null ? DateTime.tryParse(v) ?? DateTime.now() : DateTime.now();
            final d = await showDatePicker(
              context: context,
              initialDate: initial,
              firstDate: DateTime(2020),
              lastDate: DateTime(2030),
            );
            if (d != null) {
              final iso =
                  '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
              setState(() => _details[f.key] = iso);
            }
          },
          child: InputDecorator(
            decoration: InputDecoration(
                labelText: f.required ? '${f.label} *' : f.label,
                suffixIcon: const Icon(Icons.calendar_today_outlined, size: 18)),
            child: Text(_details[f.key]?.toString() ?? 'Pick a date'),
          ),
        );
      case _SubFieldKind.month:
        return InkWell(
          onTap: () async {
            final v = _details[f.key] as String?;
            final initial = v != null && v.length == 7
                ? DateTime.tryParse('$v-01') ?? DateTime.now()
                : DateTime.now();
            final d = await showDatePicker(
              context: context,
              initialDate: initial,
              firstDate: DateTime(2020),
              lastDate: DateTime(2030),
            );
            if (d != null) {
              final iso =
                  '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}';
              setState(() => _details[f.key] = iso);
            }
          },
          child: InputDecorator(
            decoration: InputDecoration(
                labelText: f.required ? '${f.label} *' : f.label,
                suffixIcon: const Icon(Icons.calendar_today_outlined, size: 18)),
            child: Text(_details[f.key]?.toString() ?? 'Pick a month'),
          ),
        );
      case _SubFieldKind.checkbox:
        return Row(children: [
          Checkbox(
            value: _details[f.key] == true,
            onChanged: (v) => setState(() => _details[f.key] = v ?? false),
          ),
          Text(f.label, style: const TextStyle(fontSize: 13)),
        ]);
      case _SubFieldKind.textarea:
        return TextField(
          maxLines: 3,
          decoration: InputDecoration(
              labelText: f.required ? '${f.label} *' : f.label, hintText: f.placeholder),
          onChanged: (v) => _details[f.key] = v,
        );
    }
  }
}

enum _SubFieldKind { select, text, number, date, month, checkbox, textarea }

class _SubField {
  const _SubField({
    required this.kind,
    required this.key,
    required this.label,
    this.options,
    this.placeholder,
    this.required = false,
  });
  final _SubFieldKind kind;
  final String key;
  final String label;
  final List<String>? options;
  final String? placeholder;
  final bool required;
}

List<_SubField> _subFieldsFor(String code) {
  switch (code) {
    case 'food':
      return const [
        _SubField(
            kind: _SubFieldKind.select,
            key: 'meal_type',
            label: 'Meal type',
            options: ['Breakfast', 'Lunch', 'Snacks', 'Dinner', 'Event'],
            required: true),
        _SubField(kind: _SubFieldKind.number, key: 'people', label: 'Number of people'),
        _SubField(
            kind: _SubFieldKind.text, key: 'restaurant', label: 'Restaurant / vendor name'),
      ];
    case 'travel':
      return const [
        _SubField(
            kind: _SubFieldKind.select,
            key: 'mode',
            label: 'Mode of travel',
            options: ['Cab', 'Train', 'Flight', 'Bus', 'Own vehicle'],
            required: true),
        _SubField(
            kind: _SubFieldKind.text,
            key: 'from',
            label: 'From',
            placeholder: 'e.g. Mumbai',
            required: true),
        _SubField(
            kind: _SubFieldKind.text,
            key: 'to',
            label: 'To',
            placeholder: 'e.g. Pune',
            required: true),
        _SubField(
            kind: _SubFieldKind.date,
            key: 'travel_date',
            label: 'Travel date',
            required: true),
        _SubField(kind: _SubFieldKind.checkbox, key: 'round_trip', label: 'Round trip'),
      ];
    case 'fuel':
      return const [
        _SubField(
            kind: _SubFieldKind.select,
            key: 'vehicle_type',
            label: 'Vehicle type',
            options: ['Own', 'Company'],
            required: true),
        _SubField(kind: _SubFieldKind.number, key: 'distance_km', label: 'Distance (km)'),
        _SubField(
            kind: _SubFieldKind.select,
            key: 'fuel_type',
            label: 'Fuel type',
            options: ['Petrol', 'Diesel', 'CNG', 'Electric'],
            required: true),
      ];
    case 'hotel':
      return const [
        _SubField(
            kind: _SubFieldKind.text,
            key: 'city',
            label: 'City',
            placeholder: 'e.g. Bengaluru',
            required: true),
        _SubField(
            kind: _SubFieldKind.text, key: 'hotel_name', label: 'Hotel name', required: true),
        _SubField(
            kind: _SubFieldKind.select,
            key: 'purpose',
            label: 'Purpose',
            options: ['Client visit', 'Training', 'Offsite', 'Other'],
            required: true),
      ];
    case 'medical':
      return const [
        _SubField(
            kind: _SubFieldKind.select,
            key: 'nature',
            label: 'Nature',
            options: ['Consultation', 'Pharmacy', 'Hospitalization', 'Diagnostic'],
            required: true),
        _SubField(
            kind: _SubFieldKind.text,
            key: 'provider',
            label: 'Provider / hospital name',
            required: true),
      ];
    case 'telephone':
      return const [
        _SubField(
            kind: _SubFieldKind.month,
            key: 'billing_month',
            label: 'Billing month',
            required: true),
        _SubField(
            kind: _SubFieldKind.select,
            key: 'provider',
            label: 'Provider',
            options: ['Airtel', 'Jio', 'Vi (Vodafone-Idea)', 'BSNL', 'Other'],
            required: true),
        _SubField(
            kind: _SubFieldKind.select,
            key: 'plan',
            label: 'Plan',
            options: ['Work line', 'Personal used for work'],
            required: true),
      ];
    case 'other':
      return const [
        _SubField(
            kind: _SubFieldKind.textarea,
            key: 'purpose',
            label: 'Purpose — what was this for?',
            placeholder: 'Explain in detail. This is required for the Other category.',
            required: true),
      ];
    default:
      return const [];
  }
}

String jsonEncodeMap(Map<String, dynamic> m) {
  // Minimal JSON encoder for the details map — we want quotes around
  // keys and values, booleans as true/false, no nulls, escape quotes.
  final entries = m.entries.map((e) {
    final v = e.value;
    if (v is bool) return '"${_jsonEsc(e.key)}":${v ? 'true' : 'false'}';
    if (v is num) return '"${_jsonEsc(e.key)}":$v';
    return '"${_jsonEsc(e.key)}":"${_jsonEsc(v.toString())}"';
  });
  return '{${entries.join(',')}}';
}

String _jsonEsc(String s) =>
    s.replaceAll(r'\', r'\\').replaceAll('"', r'\"').replaceAll('\n', r'\n');
