import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../api.dart';
import '../auth.dart';
import '../theme.dart';

class ReimbursementsScreen extends StatefulWidget {
  const ReimbursementsScreen({super.key});
  @override
  State<ReimbursementsScreen> createState() => _ReimbursementsScreenState();
}

class _ReimbursementsScreenState extends State<ReimbursementsScreen> {
  List<Map<String, dynamic>> _claims = [];
  bool _loading = true;
  String? _err;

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
      final r = await Api.instance.get('/reimbursements');
      final list = ((r as Map<String, dynamic>)['data'] as List)
          .cast<Map<String, dynamic>>();
      setState(() {
        _claims = list;
        _loading = false;
      });
    } on ApiException catch (e) {
      setState(() {
        _err = e.message;
        _loading = false;
      });
    }
  }

  Future<void> _openCreate() async {
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => const _CreateClaimSheet(),
    );
    if (ok == true) {
      await _load();
    }
  }

  Future<void> _updateStatus(int id, String status) async {
    setState(() => _loading = true);
    try {
      await Api.instance.patch('/reimbursements/$id', body: {'status': status});
      await _load();
    } on ApiException catch (e) {
      setState(() {
        _err = e.message;
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final isAdmin = Auth.instance.me?.isAdmin == true;

    return Scaffold(
      backgroundColor: kBg,
      floatingActionButton: isAdmin
          ? null
          : FloatingActionButton.extended(
              backgroundColor: kIndigo,
              onPressed: _openCreate,
              icon: const Icon(Icons.add, color: Colors.white),
              label: const Text(
                'New claim',
                style: TextStyle(color: Colors.white),
              ),
            ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading && _claims.isEmpty
            ? const Center(child: CircularProgressIndicator())
            : _err != null
                ? _errorState()
                : _claims.isEmpty
                    ? _emptyState(isAdmin)
                    : ListView.separated(
                        padding: const EdgeInsets.fromLTRB(16, 16, 16, 96),
                        itemCount: _claims.length,
                        separatorBuilder: (_, __) =>
                            const SizedBox(height: 10),
                        itemBuilder: (_, i) => _claimCard(_claims[i], isAdmin),
                      ),
      ),
    );
  }

  Widget _errorState() {
    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        const SizedBox(height: 80),
        Center(
          child: Text(
            _err ?? 'Failed to load',
            style: const TextStyle(color: kRoseDark),
            textAlign: TextAlign.center,
          ),
        ),
        const SizedBox(height: 12),
        Center(
          child: OutlinedButton(onPressed: _load, child: const Text('Retry')),
        ),
      ],
    );
  }

  Widget _emptyState(bool isAdmin) {
    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        const SizedBox(height: 80),
        const Icon(Icons.receipt_long_outlined,
            size: 56, color: kBorder),
        const SizedBox(height: 12),
        Text(
          isAdmin ? 'No reimbursement claims yet.' : "You haven't claimed anything yet.",
          textAlign: TextAlign.center,
          style: const TextStyle(color: kSubText),
        ),
        if (!isAdmin) ...[
          const SizedBox(height: 16),
          Center(
            child: ElevatedButton.icon(
              onPressed: _openCreate,
              icon: const Icon(Icons.add),
              label: const Text('Submit a claim'),
            ),
          ),
        ],
      ],
    );
  }

  Widget _claimCard(Map<String, dynamic> c, bool isAdmin) {
    final status = (c['status'] as String?) ?? 'pending';
    final amount = (c['amount']?.toString()) ?? '0';
    final category = (c['category'] as String?) ?? '—';
    final desc = c['description'] as String?;
    final inserted = c['inserted_at'] as String?;
    final emp = c['employee'] as Map<String, dynamic>?;
    final empName = emp?['name'] as String?;
    final empCode = emp?['employee_code'] as String?;

    final palette = _statusPalette(status);

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: kCard,
        border: Border.all(color: kBorderSoft),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (isAdmin && empName != null)
                    Text(
                      '$empName · ${empCode ?? "—"}',
                      style: const TextStyle(
                          color: kSubText, fontSize: 11, fontWeight: FontWeight.w500),
                    ),
                  const SizedBox(height: 2),
                  Text(
                    category,
                    style: const TextStyle(
                        color: kText, fontSize: 15, fontWeight: FontWeight.w600),
                  ),
                ],
              ),
            ),
            Text(
              '₹$amount',
              style: const TextStyle(
                  color: kText, fontSize: 18, fontWeight: FontWeight.w700),
            ),
          ]),
          const SizedBox(height: 8),
          if (desc != null && desc.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Text(
                desc,
                style: const TextStyle(color: kSubText, fontSize: 12),
              ),
            ),
          Row(children: [
            Container(
              padding:
                  const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(
                color: palette.bg,
                borderRadius: BorderRadius.circular(99),
              ),
              child: Text(
                status.toUpperCase(),
                style: TextStyle(
                  color: palette.fg,
                  fontSize: 10,
                  fontWeight: FontWeight.w600,
                  letterSpacing: 1.0,
                ),
              ),
            ),
            const Spacer(),
            if (inserted != null)
              Text(
                _formatDate(inserted),
                style: const TextStyle(color: kMuted, fontSize: 11),
              ),
          ]),
          if (isAdmin && status == 'pending') ...[
            const SizedBox(height: 12),
            Row(children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: () => _updateStatus(c['id'] as int, 'rejected'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: kRoseDark,
                    side: const BorderSide(color: kRose),
                  ),
                  child: const Text('Reject'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: ElevatedButton(
                  onPressed: () => _updateStatus(c['id'] as int, 'approved'),
                  style: ElevatedButton.styleFrom(backgroundColor: kEmerald),
                  child: const Text('Approve'),
                ),
              ),
            ]),
          ],
          if (isAdmin && status == 'approved') ...[
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton.icon(
                onPressed: () => _updateStatus(c['id'] as int, 'paid'),
                icon: const Icon(Icons.payments_outlined, size: 18),
                label: const Text('Mark as paid'),
              ),
            ),
          ],
        ],
      ),
    );
  }

  String _formatDate(String iso) {
    try {
      return DateFormat('d MMM, h:mm a').format(DateTime.parse(iso).toLocal());
    } catch (_) {
      return iso;
    }
  }

  _StatusPalette _statusPalette(String status) {
    switch (status) {
      case 'approved':
        return _StatusPalette(kEmerald.withValues(alpha: 0.12), kEmeraldDark);
      case 'rejected':
        return _StatusPalette(kRose.withValues(alpha: 0.12), kRoseDark);
      case 'paid':
        return _StatusPalette(kIndigo.withValues(alpha: 0.12), kIndigo);
      case 'pending':
      default:
        return _StatusPalette(kAmber.withValues(alpha: 0.18), kAmberDark);
    }
  }
}

class _StatusPalette {
  _StatusPalette(this.bg, this.fg);
  final Color bg;
  final Color fg;
}

class _CreateClaimSheet extends StatefulWidget {
  const _CreateClaimSheet();
  @override
  State<_CreateClaimSheet> createState() => _CreateClaimSheetState();
}

class _CreateClaimSheetState extends State<_CreateClaimSheet> {
  String _category = 'Travel';
  final _amountCtrl = TextEditingController();
  final _descCtrl = TextEditingController();
  bool _busy = false;
  String? _err;

  static const _categories = [
    'Travel',
    'Meals',
    'Internet / Mobile',
    'Office supplies',
    'Medical',
    'Training',
    'Other',
  ];

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _err = null;
    });
    try {
      await Api.instance.post('/reimbursements', body: {
        'category': _category,
        'amount': _amountCtrl.text.trim(),
        'description': _descCtrl.text.trim(),
      });
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    return Padding(
      padding: EdgeInsets.only(bottom: media.viewInsets.bottom),
      child: Container(
        decoration: const BoxDecoration(
          color: kCard,
          borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        ),
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                width: 36,
                height: 4,
                decoration: BoxDecoration(
                  color: kBorder,
                  borderRadius: BorderRadius.circular(99),
                ),
              ),
            ),
            const SizedBox(height: 16),
            const Text(
              'New reimbursement claim',
              style: TextStyle(
                  color: kText, fontSize: 18, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 4),
            const Text(
              'Your admin will review and either approve or reject. Approved claims appear in your next payslip or as an adhoc payout.',
              style: TextStyle(color: kSubText, fontSize: 12),
            ),
            const SizedBox(height: 18),
            DropdownButtonFormField<String>(
              value: _category,
              decoration: const InputDecoration(labelText: 'Category'),
              items: _categories
                  .map((c) => DropdownMenuItem(value: c, child: Text(c)))
                  .toList(),
              onChanged: (v) => setState(() => _category = v ?? 'Other'),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _amountCtrl,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(
                labelText: 'Amount (₹)',
                hintText: '0',
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _descCtrl,
              maxLines: 3,
              decoration: const InputDecoration(
                labelText: 'Description',
                hintText: 'e.g. Cab to client meeting at HSR Layout',
              ),
            ),
            if (_err != null) ...[
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                    color: kRose.withValues(alpha: 0.1),
                    border:
                        Border.all(color: kRose.withValues(alpha: 0.4)),
                    borderRadius: BorderRadius.circular(10)),
                child: Text(_err!,
                    style:
                        const TextStyle(color: kRoseDark, fontSize: 12)),
              ),
            ],
            const SizedBox(height: 18),
            Row(children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: _busy ? null : () => Navigator.pop(context, false),
                  child: const Text('Cancel'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: ElevatedButton(
                  onPressed: _busy ? null : _submit,
                  child: Text(_busy ? 'Submitting…' : 'Submit claim'),
                ),
              ),
            ]),
            const SizedBox(height: 12),
          ],
        ),
      ),
    );
  }
}
