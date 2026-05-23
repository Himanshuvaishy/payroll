import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../api.dart';
import '../auth.dart';
import '../theme.dart';

class LeaveApplyScreen extends StatefulWidget {
  const LeaveApplyScreen({super.key});
  @override
  State<LeaveApplyScreen> createState() => _LeaveApplyScreenState();
}

class _LeaveApplyScreenState extends State<LeaveApplyScreen> {
  List<dynamic> _types = const [];
  // Company holidays (set of YYYY-MM-DD strings) — used to exclude
  // declared holidays from the working-day count and to mirror the
  // web behaviour where Sundays + holidays don't burn quota.
  Set<String> _holidays = const {};
  // Whether the employee has checked in today. Gates the Emergency
  // Leave option in the picker; backend re-checks on submit so this
  // is purely UX. Refreshed when the screen loads.
  bool _checkedInToday = false;
  int? _typeId;
  DateTime? _start;
  DateTime? _end;
  final _reason = TextEditingController();
  bool _busy = false;
  String? _err;

  // Today (date-only) used as min for date pickers — backdated leaves
  // are rejected by the backend, so prevent them here too.
  DateTime get _today {
    final n = DateTime.now();
    return DateTime(n.year, n.month, n.day);
  }

  String _fmtIso(DateTime d) => DateFormat('yyyy-MM-dd').format(d);

  @override
  void initState() {
    super.initState();
    _loadTypes();
    _loadHolidays();
    _loadCheckInStatus();
  }

  Future<void> _loadCheckInStatus() async {
    try {
      // /attendance/status returns the user's active log if any.
      // active.check_in_at + work_date == today → they're checked in.
      final r = await Api.instance.get('/attendance/status');
      final data = (r as Map<String, dynamic>)['data'] as Map<String, dynamic>?;
      final active = data?['active'] as Map<String, dynamic>?;
      final today = _fmtIso(_today);
      final wd = active?['work_date'] as String?;
      setState(() {
        _checkedInToday = active != null && wd == today;
      });
    } catch (_) {}
  }

  Future<void> _loadTypes() async {
    try {
      final r = await Api.instance.get('/leave/types');
      setState(() {
        _types = (r as Map<String, dynamic>)['data'] as List;
        // Leave type is required — don't auto-pick the first one. Force
        // the user to choose (matches web behaviour that surfaces an
        // explicit error when the type dropdown is left at "Select…").
        _typeId = null;
      });
    } catch (_) {}
  }

  Future<void> _loadHolidays() async {
    try {
      final r = await Api.instance.get('/leave/holidays');
      final list = ((r as Map<String, dynamic>)['data'] as List)
          .cast<Map<String, dynamic>>();
      setState(() {
        _holidays = list.map((h) => h['date'] as String).toSet();
      });
    } catch (_) {
      // Non-critical: day count just falls back to "Sundays only".
    }
  }

  Future<void> _pick(bool start) async {
    final today = _today;
    final minStart = today;
    final minEnd = _start ?? today;
    final initial = start ? (_start ?? today) : (_end ?? _start ?? today);
    final picked = await showDatePicker(
      context: context,
      initialDate: initial.isBefore(start ? minStart : minEnd)
          ? (start ? minStart : minEnd)
          : initial,
      firstDate: start ? minStart : minEnd,
      lastDate: DateTime(today.year + 2),
    );
    if (picked != null) {
      setState(() {
        if (start) {
          _start = picked;
          if (_end == null || _end!.isBefore(picked)) _end = picked;
        } else {
          _end = picked;
        }
      });
    }
  }

  // Count working days between _start and _end inclusive, excluding
  // Sundays and company holidays. Mirrors backend
  // Attendance.working_days_between/3.
  int get _workingDays {
    if (_start == null || _end == null) return 0;
    if (_end!.isBefore(_start!)) return 0;
    var count = 0;
    var d = _start!;
    // Weekly off days (default Sun) from /me — falls back to Sunday-
    // only if Auth hasn't loaded yet, so the count is never zero.
    final weeklyOff = Auth.instance.me?.weeklyOffDays ?? const [7];
    while (!d.isAfter(_end!)) {
      final iso = _fmtIso(d);
      if (!weeklyOff.contains(d.weekday) && !_holidays.contains(iso)) {
        count++;
      }
      d = d.add(const Duration(days: 1));
    }
    return count;
  }

  // Find the currently-selected type so we can read its `code` (e.g.
  // "SL" or "OTH") for the Other-needs-reason rule.
  Map<String, dynamic>? get _selectedType {
    if (_typeId == null) return null;
    final t = _types.firstWhere(
      (x) => (x as Map)['id'] == _typeId,
      orElse: () => const {},
    );
    return t is Map<String, dynamic> ? t : Map<String, dynamic>.from(t as Map);
  }

  bool get _isOther => (_selectedType?['code'] as String?) == 'OTH';
  bool get _isEmergency => (_selectedType?['code'] as String?) == 'EML';

  Future<void> _submit() async {
    if (_typeId == null) {
      setState(() => _err = 'Please pick a leave type.');
      return;
    }
    if (_start == null || _end == null) {
      setState(() => _err = 'Please pick From and To dates.');
      return;
    }
    if (_start!.isBefore(_today)) {
      setState(() => _err =
          'Leaves cannot start in the past. Ask your admin to mark past days for you.');
      return;
    }
    // "Other" leave type requires a reason — admin needs context
    // since Other could be anything (wedding, family, personal etc.).
    // Sick Leave doesn't enforce this because "sick" is self-explanatory.
    if (_isOther && _reason.text.trim().length < 3) {
      setState(() => _err =
          "Please write a short reason for 'Other' leave (e.g. wedding, family work).");
      return;
    }
    // Emergency leave also needs a reason — admin gets a 🚨 ping
    // and needs to know why immediately.
    if (_isEmergency && _reason.text.trim().length < 3) {
      setState(() => _err =
          "Please write a short reason for the emergency.");
      return;
    }
    setState(() {
      _busy = true;
      _err = null;
    });
    try {
      await Api.instance.post('/leave/requests', body: {
        'leave_type_id': _typeId,
        'start_date': _fmtIso(_start!),
        'end_date': _fmtIso(_end!),
        'reason': _reason.text.trim(),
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
    return Scaffold(
      appBar: AppBar(title: const Text('Apply for leave')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text.rich(
          TextSpan(
            children: [
              TextSpan(
                  text: 'Type of leave ',
                  style: TextStyle(color: context.pSubText, fontSize: 12)),
              const TextSpan(
                  text: '*',
                  style: TextStyle(color: kRose, fontSize: 12)),
            ],
          ),
        ),
        const SizedBox(height: 6),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          decoration: BoxDecoration(
            color: context.pBg,
            border: Border.all(color: context.pBorder),
            borderRadius: BorderRadius.circular(10),
          ),
          child: DropdownButton<int>(
            value: _typeId,
            isExpanded: true,
            underline: const SizedBox(),
            dropdownColor: context.pBg,
            // Employees see Sick Leave + Other always, plus
            // Emergency Leave (EML) only if they've checked in today.
            // Backend re-validates on submit so this is purely UX.
            items: _types
                .where((t) {
                  final code = (t as Map)['code']?.toString();
                  if (code == 'SL' || code == 'OTH') return true;
                  if (code == 'EML') return _checkedInToday;
                  return false;
                })
                .map((t) {
                  final code = (t as Map)['code']?.toString();
                  final isEml = code == 'EML';
                  return DropdownMenuItem<int>(
                    value: (t as Map)['id'] as int,
                    child: Text(
                      isEml
                          ? '🚨 ${t['name']}'
                          : t['name'].toString(),
                      style: TextStyle(
                        color: isEml ? kRose : context.pText,
                        fontWeight: isEml ? FontWeight.w600 : FontWeight.normal,
                      ),
                    ),
                  );
                })
                .toList(),
            onChanged: (v) {
              setState(() {
                _typeId = v;
                // Emergency leave is always for TODAY only — lock
                // both dates the moment EML is picked so the user
                // can't end up with a stale future date after
                // switching from another type.
                if (_isEmergency) {
                  _start = _today;
                  _end = _today;
                }
              });
            },
          ),
        ),
        const SizedBox(height: 16),
        Row(children: [
          Expanded(child: _dateField('From', _start, () => _pick(true))),
          const SizedBox(width: 10),
          Expanded(child: _dateField('To', _end, () => _pick(false))),
        ]),
        if (_workingDays > 0) ...[
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: context.pBg,
              border: Border.all(color: context.pBorder),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Text(
              '$_workingDays working day(s) — Sundays and company holidays in this range are excluded from the count.',
              style: TextStyle(color: context.pSubText, fontSize: 11),
            ),
          ),
        ],
        const SizedBox(height: 16),
        // Label gains a required asterisk when "Other" or Emergency
        // is picked. Sick Leave doesn't require a reason — but for
        // Other and Emergency, admin needs context to approve, so
        // it's enforced.
        Text.rich(
          TextSpan(
            children: [
              TextSpan(
                  text: 'Why',
                  style: TextStyle(color: context.pSubText, fontSize: 12)),
              if (_isOther || _isEmergency)
                const TextSpan(
                    text: ' *',
                    style: TextStyle(color: kRose, fontSize: 12)),
            ],
          ),
        ),
        const SizedBox(height: 6),
        TextField(
          controller: _reason,
          maxLines: 3,
          decoration: InputDecoration(
            hintText: _isEmergency
                ? 'Required — e.g. Family emergency, urgent doctor visit'
                : _isOther
                    ? 'Required — e.g. Wedding, family function, personal work'
                    : 'Optional — e.g. fever, cold',
          ),
          onChanged: (_) => setState(() {}),
        ),
        const SizedBox(height: 16),
        if (_err != null)
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: kRose.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Text(_err!, style: const TextStyle(color: kRose, fontSize: 12)),
          ),
        const SizedBox(height: 12),
        ElevatedButton(
          onPressed: _busy ? null : _submit,
          child: Text(_busy ? 'Sending…' : 'Send request'),
        ),
      ]),
    );
  }

  Widget _dateField(String label, DateTime? value, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      child: InputDecorator(
        decoration: InputDecoration(labelText: label),
        child: Text(
          value == null ? 'Pick a date' : DateFormat('d MMM yyyy').format(value),
          style: TextStyle(color: value == null ? context.pSubText : context.pText),
        ),
      ),
    );
  }
}
