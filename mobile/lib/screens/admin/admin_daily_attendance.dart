import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../api.dart';
import '../../theme.dart';

class AdminDailyAttendanceScreen extends StatefulWidget {
  const AdminDailyAttendanceScreen({super.key});
  @override
  State<AdminDailyAttendanceScreen> createState() =>
      _AdminDailyAttendanceScreenState();
}

class _AdminDailyAttendanceScreenState
    extends State<AdminDailyAttendanceScreen> {
  DateTime _date = DateTime.now();
  List<Map<String, dynamic>> _entries = [];
  List<Map<String, dynamic>> _pending = [];
  Map<int, _Edit> _edits = {};
  bool _loading = true;
  bool _saving = false;
  String? _err;
  String? _info;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final dStr = DateFormat('yyyy-MM-dd').format(_date);
    try {
      final r = await Api.instance
          .get('/admin/attendance/roll-call?date=$dStr');
      final list = ((r as Map)['data']['entries'] as List).cast<Map<String, dynamic>>();
      _entries = list;
      _edits = {
        for (final e in list)
          e['employee_id'] as int: _Edit(
            status: e['status'] as String,
            reason: e['reason']?.toString() ?? '',
            original: e['status'] as String,
          ),
      };
      try {
        final p = await Api.instance.get('/admin/attendance/pending-reviews');
        _pending = ((p as Map)['data'] as List).cast<Map<String, dynamic>>();
      } catch (_) {
        _pending = [];
      }
      setState(() => _loading = false);
    } on ApiException catch (e) {
      setState(() {
        _loading = false;
        _err = e.message;
      });
    }
  }

  /// Per-day shift override — flips the employee between Kitchen
  /// AM and PM for the SELECTED DATE only. Tomorrow they default
  /// back to their permanent shift. Backed by the
  /// /employees/:id/shift-override endpoint and the
  /// `shift_overrides` table.
  Future<void> _setShiftOverride(int empId, String newShift) async {
    final dStr = DateFormat('yyyy-MM-dd').format(_date);
    setState(() {
      _err = null;
      _info = null;
    });
    try {
      await Api.instance.post(
        '/employees/$empId/shift-override',
        body: {'date': dStr, 'shift': newShift},
      );
      await _load();
      if (!mounted) return;
      setState(() => _info = 'Shift changed for $dStr only — reverts tomorrow.');
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } catch (_) {
      setState(() => _err = 'Could not change shift.');
    }
  }

  Future<void> _clearShiftOverride(int empId) async {
    final dStr = DateFormat('yyyy-MM-dd').format(_date);
    setState(() {
      _err = null;
      _info = null;
    });
    try {
      await Api.instance
          .delete('/employees/$empId/shift-override?date=$dStr');
      await _load();
      if (!mounted) return;
      setState(() => _info = 'Reverted to default shift.');
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } catch (_) {
      setState(() => _err = 'Could not clear override.');
    }
  }

  void _setStatus(int empId, String status) {
    setState(() {
      final e = _edits[empId];
      if (e == null) return;
      // Toggle off if already this status
      if (e.status == status) {
        _edits[empId] = e.copyWith(status: e.original);
      } else {
        _edits[empId] = e.copyWith(status: status);
      }
    });
  }

  void _markAllPresent() {
    setState(() {
      for (final id in _edits.keys) {
        _edits[id] = _edits[id]!.copyWith(status: 'present');
      }
    });
  }

  Future<void> _save() async {
    final changed = _entries.where((e) {
      final ed = _edits[e['employee_id']];
      return ed != null && ed.status != ed.original;
    }).toList();

    if (changed.isEmpty) {
      setState(() => _info = 'No changes.');
      return;
    }

    setState(() {
      _saving = true;
      _err = null;
      _info = null;
    });
    try {
      await Api.instance.post('/admin/attendance/mark', body: {
        'date': DateFormat('yyyy-MM-dd').format(_date),
        'entries': changed.map((e) {
          final ed = _edits[e['employee_id']]!;
          return {
            'employee_id': e['employee_id'],
            'status': ed.status,
            'reason': ed.reason.isEmpty ? null : ed.reason,
          };
        }).toList(),
      });
      setState(() => _info = 'Saved ${changed.length} change(s).');
      await _load();
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } finally {
      setState(() => _saving = false);
    }
  }

  Future<void> _decide(int logId, String decision) async {
    try {
      await Api.instance
          .post('/admin/attendance/logs/$logId/review', body: {'decision': decision});
      await _load();
    } on ApiException catch (e) {
      _showError(e.message);
    }
  }

  void _showError(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(2024),
      lastDate: DateTime.now().add(const Duration(days: 30)),
    );
    if (picked != null) {
      setState(() => _date = picked);
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    // Group by shift. The Salad House has four:
    //   morning + evening  — kitchen shifts (Divya's primary workforce)
    //   tech + ops         — engineering / business teams
    // Mobile was only rendering morning + evening, so tech/ops staff
    // (Himanshu, Anubhav, Harshit, etc.) were invisible on the Daily
    // tab. We bucket explicitly and add a final "Other" fallback so
    // any future shift type doesn't silently disappear.
    final morning = _entries.where((e) => e['shift'] == 'morning').toList();
    final evening = _entries.where((e) => e['shift'] == 'evening').toList();
    final tech = _entries.where((e) => e['shift'] == 'tech').toList();
    final ops = _entries.where((e) => e['shift'] == 'ops').toList();
    final other = _entries
        .where((e) => !['morning', 'evening', 'tech', 'ops']
            .contains(e['shift']?.toString()))
        .toList();

    final changed = _entries.where((e) {
      final ed = _edits[e['employee_id']];
      return ed != null && ed.status != ed.original;
    }).length;

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.all(16), children: [
        Row(children: [
          Expanded(
            child: Text('Daily attendance',
                style: Theme.of(context).textTheme.titleLarge),
          ),
          OutlinedButton.icon(
            icon: const Icon(Icons.calendar_today, size: 16),
            label: Text(DateFormat('d MMM').format(_date)),
            onPressed: _pickDate,
            style: OutlinedButton.styleFrom(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            ),
          ),
        ]),
        const SizedBox(height: 4),
        Text(
            'Tap names for full history. Click button again to undo.',
            style: TextStyle(color: context.pSubText, fontSize: 12)),

        if (_info != null) ...[
          const SizedBox(height: 12),
          _banner(_info!, kEmerald),
        ],
        if (_err != null) ...[
          const SizedBox(height: 12),
          _banner(_err!, kRose),
        ],

        if (_loading)
          const Padding(
              padding: EdgeInsets.all(40),
              child: Center(child: CircularProgressIndicator())),

        if (!_loading && _pending.isNotEmpty) ...[
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: const Color(0xFFFFFBEB),
              border: Border.all(color: const Color(0xFFFBBF24).withValues(alpha: 0.4)),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('⚠ Late check-ins — needs your decision (${_pending.length})',
                  style: const TextStyle(
                      color: kAmberDark, fontWeight: FontWeight.w600)),
              const SizedBox(height: 4),
              Text('Each employee checked in past their shift window.',
                  style: TextStyle(color: context.pSubText, fontSize: 11)),
              const SizedBox(height: 10),
              for (final p in _pending) _pendingCard(p),
            ]),
          ),
        ],

        if (!_loading && _entries.isNotEmpty) ...[
          const SizedBox(height: 16),
          // Mark all present CTA
          GestureDetector(
            onTap: _markAllPresent,
            child: Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: kEmerald.withValues(alpha: 0.08),
                border: Border.all(color: kEmerald.withValues(alpha: 0.4)),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(children: [
                Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                      const Text('📋 Mark all present',
                          style: TextStyle(
                              color: kEmeraldDark,
                              fontWeight: FontWeight.w600)),
                      const SizedBox(height: 2),
                      Text(
                          'Tap any name afterward to switch to Half / Absent.',
                          style: TextStyle(color: context.pSubText, fontSize: 11)),
                    ])),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(
                    color: kEmerald,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: const Text('✓',
                      style: TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.bold,
                          fontSize: 14)),
                ),
              ]),
            ),
          ),
          const SizedBox(height: 16),
          // Labels match the web's shiftLabel() so admin sees the
          // same names across both surfaces. Emoji icons stay for the
          // visual scan that kitchen managers prefer on mobile.
          if (morning.isNotEmpty)
            _shiftSection('🌅 Kitchen team AM (morning shift)', morning),
          if (evening.isNotEmpty)
            _shiftSection('🌙 Kitchen team PM (evening shift)', evening),
          if (tech.isNotEmpty) _shiftSection('💻 Tech team', tech),
          if (ops.isNotEmpty) _shiftSection('📊 Ops team', ops),
          if (other.isNotEmpty) _shiftSection('👥 Other', other),

          if (changed > 0) ...[
            const SizedBox(height: 16),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                onPressed: _saving ? null : _save,
                child: Text(_saving ? 'Saving…' : 'Save $changed change(s)'),
              ),
            ),
          ],
        ],
      ]),
    );
  }

  Widget _shiftSection(String title, List<Map<String, dynamic>> rows) {
    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: context.pCard,
        border: Border.all(color: context.pBorderSoft),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('$title  (${rows.length})',
            style: TextStyle(fontWeight: FontWeight.w600, color: context.pText)),
        const SizedBox(height: 10),
        for (final r in rows) _row(r),
      ]),
    );
  }

  Widget _row(Map<String, dynamic> r) {
    final empId = r['employee_id'] as int;
    final ed = _edits[empId];
    if (ed == null) return const SizedBox.shrink();
    final isPast = DateTime(_date.year, _date.month, _date.day)
        .isBefore(DateTime.now().subtract(const Duration(hours: 12)));
    final changed = ed.status != ed.original;

    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: changed ? kIndigo.withValues(alpha: 0.06) : Colors.transparent,
        border: Border.all(
            color: changed ? kIndigo.withValues(alpha: 0.4) : context.pBorderSoft),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(r['name']?.toString() ?? r['employee_code'].toString(),
                  style: TextStyle(
                      color: context.pText, fontWeight: FontWeight.w500)),
              const SizedBox(height: 2),
              Wrap(spacing: 6, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                Text(r['employee_code'].toString(),
                    style: TextStyle(
                        color: context.pMuted, fontSize: 11, fontFamily: 'monospace')),
                // Green check + time only when the log's effective
                // status is Present or Half-day. If admin marked the
                // row Absent the green check is misleading — the
                // physical check-in might have happened (a phone tap)
                // but the day shouldn't render as if the person was
                // "in". Show a faded "marked absent" pill instead so
                // the time isn't lost entirely.
                if (r['source'] == 'log' && r['check_in_at'] != null && r['review_status'] != 'absent')
                  Text(
                      '✓ ${DateFormat('h:mm a').format(DateTime.parse(r['check_in_at'].toString()).toLocal())}',
                      style: const TextStyle(color: kEmeraldDark, fontSize: 11)),
                // "Xm late" amber pill — only when the check-in
                // is past the shift cutoff. Same _lateBy() helper as
                // the pending-review card, so admin sees the delay
                // duration in one glance whether or not the row
                // still needs a review decision.
                if (r['source'] == 'log' &&
                    r['check_in_at'] != null &&
                    r['review_status'] != 'absent' &&
                    _isLate(r['check_in_at'].toString(), r['shift']?.toString() ?? ''))
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    decoration: BoxDecoration(
                      color: kAmber.withValues(alpha: 0.15),
                      borderRadius: BorderRadius.circular(99),
                    ),
                    child: Text(
                      _lateBy(r['check_in_at'].toString(), r['shift']?.toString() ?? ''),
                      style: const TextStyle(
                          color: kAmberDark, fontSize: 10, fontWeight: FontWeight.w600),
                    ),
                  ),
                if (r['source'] == 'log' && r['review_status'] == 'absent')
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    decoration: BoxDecoration(
                      color: kRose.withValues(alpha: 0.1),
                      borderRadius: BorderRadius.circular(99),
                    ),
                    child: const Text('marked absent',
                        style: TextStyle(color: kRose, fontSize: 10, fontWeight: FontWeight.w600)),
                  ),
                if (r['source'] == 'leave')
                  const Text('🌴 leave',
                      style: TextStyle(color: kVioletDark, fontSize: 11)),
                if (r['status'] == 'no_record' && isPast)
                  Text('❓ no record',
                      style: TextStyle(color: context.pMuted, fontSize: 11)),
                // Per-day shift swap — kitchen team only. Tapping
                // moves the employee to the other shift for THIS
                // DATE; default is restored tomorrow.
                if (r['shift'] == 'morning' || r['shift'] == 'evening')
                  _shiftSwapChip(r),
                if (r['shift_overridden'] == true)
                  _overrideBadge(r),
                if (r['shift_overridden'] == true)
                  _revertChip(r),
              ]),
            ]),
          ),
        ]),
        const SizedBox(height: 8),
        Row(children: [
          Expanded(
              child: _statusBtn(empId, 'Present', 'present', kEmerald,
                  active: ed.status == 'present')),
          const SizedBox(width: 6),
          Expanded(
              child: _statusBtn(empId, 'Half', 'half_day', kAmber,
                  active: ed.status == 'half_day')),
          const SizedBox(width: 6),
          Expanded(
              child: _statusBtn(empId, 'Absent', 'absent', kRose,
                  active: ed.status == 'absent')),
        ]),
      ]),
    );
  }

  Widget _shiftSwapChip(Map<String, dynamic> r) {
    final empId = r['employee_id'] as int;
    final currentShift = r['shift']?.toString() ?? 'morning';
    final nextShift = currentShift == 'morning' ? 'evening' : 'morning';
    final nextLabel = nextShift == 'morning' ? 'AM' : 'PM';
    return InkWell(
      onTap: () => _setShiftOverride(empId, nextShift),
      borderRadius: BorderRadius.circular(99),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
        decoration: BoxDecoration(
          color: kIndigo.withValues(alpha: 0.08),
          border: Border.all(color: kIndigo.withValues(alpha: 0.35)),
          borderRadius: BorderRadius.circular(99),
        ),
        child: Text('🔄 to $nextLabel today',
            style: const TextStyle(color: kIndigo, fontSize: 10, fontWeight: FontWeight.w600)),
      ),
    );
  }

  Widget _overrideBadge(Map<String, dynamic> r) {
    final def = r['default_shift']?.toString();
    final defLabel = def == 'morning' ? 'AM' : (def == 'evening' ? 'PM' : (def ?? '—').toUpperCase());
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: kAmber.withValues(alpha: 0.12),
        border: Border.all(color: kAmber.withValues(alpha: 0.4)),
        borderRadius: BorderRadius.circular(99),
      ),
      child: Text('today only · default $defLabel',
          style: const TextStyle(color: kAmberDark, fontSize: 9, fontWeight: FontWeight.w600)),
    );
  }

  Widget _revertChip(Map<String, dynamic> r) {
    final empId = r['employee_id'] as int;
    return InkWell(
      onTap: () => _clearShiftOverride(empId),
      borderRadius: BorderRadius.circular(99),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
        decoration: BoxDecoration(
          color: Colors.white,
          border: Border.all(color: context.pBorder),
          borderRadius: BorderRadius.circular(99),
        ),
        child: Text('✕ revert',
            style: TextStyle(color: context.pSubText, fontSize: 10)),
      ),
    );
  }

  Widget _statusBtn(int empId, String label, String status, Color color,
      {required bool active}) {
    return InkWell(
      onTap: () => _setStatus(empId, status),
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 8),
        decoration: BoxDecoration(
          color: active ? color : Colors.transparent,
          border: Border.all(color: active ? color : context.pBorder),
          borderRadius: BorderRadius.circular(8),
        ),
        alignment: Alignment.center,
        child: Text(label,
            style: TextStyle(
                color: active ? Colors.white : context.pSubText,
                fontSize: 12,
                fontWeight: FontWeight.w500)),
      ),
    );
  }

  Widget _pendingCard(Map<String, dynamic> p) {
    return Container(
      margin: const EdgeInsets.only(top: 8),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: context.pBorderSoft),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          if (p['selfie_url'] != null && p['selfie_url'].toString().isNotEmpty)
            ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: Image.network(
                'https://payroll.amigo.gg${p['selfie_url']}',
                width: 56,
                height: 56,
                fit: BoxFit.cover,
                errorBuilder: (_, __, ___) => Container(
                  width: 56,
                  height: 56,
                  color: context.pBorderSoft,
                  child: Icon(Icons.person, color: context.pMuted),
                ),
              ),
            )
          else
            Container(
                width: 56,
                height: 56,
                decoration: BoxDecoration(
                    color: context.pBorderSoft, borderRadius: BorderRadius.circular(8)),
                child: Icon(Icons.person, color: context.pMuted)),
          const SizedBox(width: 10),
          Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Text(
                    p['employee_name']?.toString() ??
                        p['employee_code'].toString(),
                    style: const TextStyle(fontWeight: FontWeight.w600)),
                Row(children: [
                  Expanded(
                    child: Text(
                        'In ${DateFormat('h:mm a').format(DateTime.parse(p['check_in_at'].toString()).toLocal())} · ${p['shift']}',
                        style: TextStyle(color: context.pMuted, fontSize: 11)),
                  ),
                  // How many minutes past the shift cutoff. Mirrors
                  // the web's `lateBy()` helper so admin sees "37m
                  // late" instead of just a raw check-in time.
                  if (p['check_in_at'] != null)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                      decoration: BoxDecoration(
                        color: kAmber.withValues(alpha: 0.15),
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Text(
                        _lateBy(p['check_in_at'].toString(), p['shift']?.toString() ?? ''),
                        style: const TextStyle(
                            color: kAmberDark, fontSize: 10, fontWeight: FontWeight.w600),
                      ),
                    ),
                ]),
                Text(p['late_reason']?.toString() ?? '—',
                    style: TextStyle(color: context.pSubText, fontSize: 12),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis),
              ])),
        ]),
        const SizedBox(height: 8),
        Row(children: [
          Expanded(
              child: _decideBtn('✓ Full', () => _decide(p['id'] as int, 'approved'),
                  color: kEmerald)),
          const SizedBox(width: 6),
          Expanded(
              child: _decideBtn('½ Half',
                  () => _decide(p['id'] as int, 'half_day'),
                  color: kAmber)),
          const SizedBox(width: 6),
          Expanded(
              child: _decideBtn('✗ Absent',
                  () => _decide(p['id'] as int, 'absent'),
                  color: kRose)),
        ]),
      ]),
    );
  }

  Widget _decideBtn(String label, VoidCallback onTap, {required Color color}) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 7),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(8),
        ),
        alignment: Alignment.center,
        child: Text(label,
            style: TextStyle(
                color: color, fontWeight: FontWeight.w600, fontSize: 11)),
      ),
    );
  }

  /// True when the check-in is strictly past the shift cutoff.
  /// Same cutoff table as `_lateBy()`; kept as a separate predicate
  /// so callers can decide whether to render the pill at all (we
  /// don't want a green-time-only row to also show "on time" — it's
  /// redundant and visually noisy).
  bool _isLate(String checkInIso, String shift) {
    const cutoffMinByShift = {
      'morning': 7 * 60 + 15,
      'evening': 14 * 60 + 15,
      'tech': 9 * 60 + 15,
      'ops': 9 * 60 + 15,
    };
    final cutoff = cutoffMinByShift[shift] ?? 8 * 60;
    final utc = DateTime.tryParse(checkInIso);
    if (utc == null) return false;
    final ist = utc.toUtc().add(const Duration(hours: 5, minutes: 30));
    return (ist.hour * 60 + ist.minute) > cutoff;
  }

  /// "37m late" / "1h 12m late" — minutes past the IST cutoff for
  /// the employee's shift. Keep the cutoff map in sync with the
  /// backend's `late?/2` (dashboard.ex) and the web's
  /// CUTOFF_IST_MIN. Returns "on time" if the check-in is at-or-
  /// before the cutoff (shouldn't happen for a pending review, but
  /// safe fallback so we don't render "-5m late").
  String _lateBy(String checkInIso, String shift) {
    const cutoffMinByShift = {
      'morning': 7 * 60 + 15, // 07:15 IST
      'evening': 14 * 60 + 15, // 14:15 IST
      'tech': 9 * 60 + 15, // 09:15 IST
      'ops': 9 * 60 + 15, // 09:15 IST
    };
    final cutoff = cutoffMinByShift[shift] ?? 8 * 60;
    final utc = DateTime.tryParse(checkInIso);
    if (utc == null) return '—';
    // IST = UTC + 5:30
    final ist = utc.toUtc().add(const Duration(hours: 5, minutes: 30));
    final checkInMin = ist.hour * 60 + ist.minute;
    final delay = checkInMin - cutoff;
    if (delay <= 0) return 'on time';
    if (delay < 60) return '${delay}m late';
    final h = delay ~/ 60;
    final m = delay % 60;
    return m == 0 ? '${h}h late' : '${h}h ${m}m late';
  }

  Widget _banner(String text, Color tone) {
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.1),
        border: Border.all(color: tone.withValues(alpha: 0.4)),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Text(text, style: TextStyle(color: tone, fontSize: 12)),
    );
  }
}

class _Edit {
  _Edit({required this.status, required this.reason, required this.original});
  final String status;
  final String reason;
  final String original;

  _Edit copyWith({String? status, String? reason}) =>
      _Edit(status: status ?? this.status, reason: reason ?? this.reason, original: original);
}
