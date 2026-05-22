import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:table_calendar/table_calendar.dart';

import '../../api.dart';
import '../../auth.dart';
import '../../theme.dart';
import '../../widgets/attendance_trend_chart.dart';

class AdminEmployeeDetailScreen extends StatefulWidget {
  const AdminEmployeeDetailScreen({
    super.key,
    required this.employeeId,
    required this.name,
    this.initialTab = 0,
  });
  final int employeeId;
  final String name;

  /// 0 = Calendar, 1 = Leaves, 2 = Profile. Defaults to Calendar.
  /// Set to 1 when deep-linking from the home "Pending approvals"
  /// card so the admin lands directly on the Approve/Reject buttons.
  final int initialTab;

  @override
  State<AdminEmployeeDetailScreen> createState() =>
      _AdminEmployeeDetailScreenState();
}

class _AdminEmployeeDetailScreenState extends State<AdminEmployeeDetailScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tab;
  Map<String, dynamic>? _profile;
  List<Map<String, dynamic>> _leaves = [];
  bool _loading = true;
  DateTime _focused = DateTime.now();

  @override
  void initState() {
    super.initState();
    _tab = TabController(
      length: 3,
      vsync: this,
      initialIndex: widget.initialTab.clamp(0, 2),
    );
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final m = '${_focused.year}-${_focused.month.toString().padLeft(2, '0')}';
      final prof = await Api.instance
          .get('/employees/${widget.employeeId}/profile?month=$m');
      _profile = prof as Map<String, dynamic>;
      final l = await Api.instance
          .get('/leave/requests?employee_id=${widget.employeeId}');
      _leaves = ((l as Map)['data'] as List).cast<Map<String, dynamic>>();
    } catch (_) {}
    setState(() => _loading = false);
  }

  Future<void> _markDate(DateTime day) async {
    final reasonCtrl = TextEditingController();
    final picked = await showModalBottomSheet<_MarkPick>(
      context: context,
      backgroundColor: kCard,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (ctx) {
        return Padding(
          padding: EdgeInsets.fromLTRB(
              16, 16, 16, MediaQuery.of(ctx).viewInsets.bottom + 16),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text(DateFormat('EEE, d MMM yyyy').format(day),
                style: const TextStyle(
                    color: kText, fontSize: 16, fontWeight: FontWeight.w600)),
            const SizedBox(height: 12),
            TextField(
              controller: reasonCtrl,
              decoration: const InputDecoration(
                labelText: 'Reason (optional)',
                hintText: 'e.g. Family wedding, sick',
              ),
            ),
            const SizedBox(height: 12),
            _markBtn('✓ Mark Present', kEmerald, () {
              Navigator.pop(
                  ctx, _MarkPick('present', reasonCtrl.text.trim()));
            }),
            const SizedBox(height: 8),
            _markBtn('½ Mark Half day', kAmber, () {
              Navigator.pop(
                  ctx, _MarkPick('half_day', reasonCtrl.text.trim()));
            }),
            const SizedBox(height: 8),
            _markBtn('✗ Mark Absent / On leave', kRose, () {
              Navigator.pop(
                  ctx,
                  _MarkPick(
                      'absent',
                      reasonCtrl.text.trim().isEmpty
                          ? 'Pre-marked by admin'
                          : reasonCtrl.text.trim()));
            }),
          ]),
        );
      },
    );

    if (picked == null) return;
    try {
      await Api.instance.post('/admin/attendance/mark', body: {
        'date': DateFormat('yyyy-MM-dd').format(day),
        'entries': [
          {
            'employee_id': widget.employeeId,
            'status': picked.status,
            'reason': picked.reason,
          }
        ],
      });
      await _load();
    } on ApiException catch (e) {
      _toast(e.message);
    }
  }

  Widget _markBtn(String label, Color color, VoidCallback onTap) {
    return SizedBox(
      width: double.infinity,
      child: OutlinedButton(
        onPressed: onTap,
        style: OutlinedButton.styleFrom(
            foregroundColor: color,
            side: BorderSide(color: color.withValues(alpha: 0.5))),
        child: Text(label),
      ),
    );
  }

  void _toast(String s) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  Future<void> _decideLeave(int id, String category) async {
    try {
      await Api.instance
          .post('/leave/requests/$id/approve', body: {'category': category});
      await _load();
    } on ApiException catch (e) {
      _toast(e.message);
    }
  }

  Future<void> _rejectLeave(int id) async {
    try {
      await Api.instance.post('/leave/requests/$id/reject', body: {});
      await _load();
    } on ApiException catch (e) {
      _toast(e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: kBg,
      appBar: AppBar(
        title: Text(widget.name),
        bottom: TabBar(
          controller: _tab,
          labelColor: kIndigo,
          unselectedLabelColor: kSubText,
          indicatorColor: kIndigo,
          tabs: const [
            Tab(text: 'Calendar'),
            Tab(text: 'Leaves'),
            Tab(text: 'Profile'),
          ],
        ),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : TabBarView(controller: _tab, children: [
              _calendarTab(),
              _leavesTab(),
              _profileTab(),
            ]),
    );
  }

  Widget _calendarTab() {
    final logs = (_profile?['data']?['attendance'] as List?) ?? const [];
    final leaves = (_profile?['data']?['leaves'] as List?) ?? const [];
    final stats = _profile?['data']?['stats'] as Map? ?? {};
    final logsByDate = <String, dynamic>{};
    for (final l in logs) {
      logsByDate[(l as Map)['work_date'].toString()] = l;
    }

    DateTime startOf(DateTime d) => DateTime(d.year, d.month, d.day);
    bool inRange(DateTime d, dynamic leave) {
      final s = DateTime.parse((leave as Map)['start_date'].toString());
      final e = DateTime.parse(leave['end_date'].toString());
      final dd = startOf(d);
      return !dd.isBefore(startOf(s)) && !dd.isAfter(startOf(e));
    }

    return ListView(padding: const EdgeInsets.all(16), children: [
      // Stats
      Wrap(spacing: 6, runSpacing: 6, children: [
        _miniStat('Present', stats['present'] ?? 0, kEmerald),
        _miniStat('Half', stats['half_day'] ?? 0, kAmber),
        _miniStat('Absent', stats['absent'] ?? 0, kRose),
        _miniStat('Pending', stats['pending_review'] ?? 0, kAmber),
        _miniStat('Leave', _decToInt(stats['leave_days']), kViolet),
      ]),
      const SizedBox(height: 12),
      // Trend chart — last 6 months attendance % as a line. Lives
      // above the calendar so the admin reads the trend first, then
      // drills into the day grid for specifics.
      AttendanceTrendChart(employeeId: widget.employeeId),
      const SizedBox(height: 12),
      const Text('Tap any date to mark present/absent/leave in advance.',
          style: TextStyle(color: kSubText, fontSize: 11)),
      const SizedBox(height: 8),
      Container(
        decoration: BoxDecoration(
            color: kCard,
            border: Border.all(color: kBorderSoft),
            borderRadius: BorderRadius.circular(12)),
        child: TableCalendar(
          firstDay: DateTime(2024, 1, 1),
          lastDay: DateTime.now().add(const Duration(days: 365)),
          focusedDay: _focused,
          onPageChanged: (d) {
            _focused = d;
            _load();
          },
          onDaySelected: (selected, focused) {
            _focused = focused;
            _markDate(selected);
          },
          headerStyle: const HeaderStyle(
            formatButtonVisible: false,
            titleCentered: true,
            titleTextStyle:
                TextStyle(color: kText, fontWeight: FontWeight.w600),
          ),
          calendarBuilders: CalendarBuilders(
            defaultBuilder: (ctx, day, _) =>
                _cell(day, logsByDate, leaves, inRange, isToday: false),
            outsideBuilder: (ctx, day, _) =>
                calendarChip(day.day, kMuted, faded: true),
            todayBuilder: (ctx, day, _) =>
                // Pass isToday so the ring renders inside the chip and
                // the cell stays the same size as its neighbours. The
                // previous wrap-in-bordered-Container approach shrunk
                // today by ~7px and visibly misaligned it.
                _cell(day, logsByDate, leaves, inRange, isToday: true),
          ),
        ),
      ),
      const SizedBox(height: 8),
      const CalendarLegend(),
    ]);
  }

  Widget _cell(DateTime day, Map<String, dynamic> logsByDate,
      List<dynamic> leaves, bool Function(DateTime, dynamic) inRange,
      {required bool isToday}) {
    final key = DateFormat('yyyy-MM-dd').format(day);
    final log = logsByDate[key];
    final onLeave = leaves.firstWhere(
      (l) =>
          ((l as Map)['status'] == 'approved' || l['status'] == 'pending') &&
          inRange(day, l),
      orElse: () => null,
    );

    // Resolve the employee's joining date so we don't paint pre-hire
    // days as "worked". Use lifetime.date_of_joining from the profile
    // payload; if missing, fall back to no clamp.
    final lifetime = _profile?['data']?['lifetime'] as Map? ?? {};
    final joiningStr = lifetime['date_of_joining']?.toString();
    final joining = joiningStr == null || joiningStr.isEmpty
        ? null
        : DateTime.tryParse(joiningStr);

    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final cellDay = DateTime(day.year, day.month, day.day);
    final isFuture = cellDay.isAfter(today);
    final isBeforeJoin = joining != null &&
        cellDay.isBefore(DateTime(joining.year, joining.month, joining.day));
    // Weekly off (default Sun, configurable per company). Falls back
    // to Sunday-only if Auth.me hasn't loaded yet.
    final weeklyOff = Auth.instance.me?.weeklyOffDays ?? const [7];
    final isSunday = weeklyOff.contains(day.weekday);

    Color color = kSubText;
    bool faded = false;

    if (isBeforeJoin) {
      // Not employed yet — leave neutral, even if there's a stale
      // log somehow.
      color = kMuted;
      faded = true;
    } else if (onLeave != null) {
      // Approved leave (planned, kViolet) vs pending leave (waiting
      // on admin, kAmber). Mirrors the employee-side calendar fix —
      // before this, pending leaves painted red which made it look
      // like the leave was already rejected.
      final leaveStatus = (onLeave as Map)['status'] as String?;
      if (leaveStatus == 'pending') {
        color = kAmber;
      } else {
        color = kViolet;
      }
    } else if (log != null) {
      final s = (log as Map)['review_status'];
      if (s == 'approved') {
        color = kEmerald;
      } else if (s == 'half_day') {
        color = kAmber;
      } else if (s == 'absent') {
        color = kRose;
      } else {
        color = kAmber;
      }
    } else if (isSunday) {
      color = kMuted;
      faded = true;
    } else if (isFuture) {
      color = kMuted;
      faded = true;
    } else {
      // Past working day (or today) after joining, no leave on file,
      // no admin-marked absent. Match the dashboard's default-to-
      // worked formula: trust the employee was present unless we have
      // explicit evidence otherwise. Calendar then visually agrees
      // with the "12 Present" badge above, which is computed the
      // same way.
      color = kEmerald;
    }

    return calendarChip(day.day, color, faded: faded, isToday: isToday);
  }

  Widget _leavesTab() {
    if (_leaves.isEmpty) {
      return const Center(
          child: Text('No leave records.', style: TextStyle(color: kSubText)));
    }
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: _leaves.length,
      separatorBuilder: (_, __) => const SizedBox(height: 8),
      itemBuilder: (ctx, i) {
        final l = _leaves[i];
        final status = l['status']?.toString() ?? '';
        Color tone = kMuted;
        if (status == 'approved') tone = kEmerald;
        if (status == 'rejected') tone = kRose;
        if (status == 'pending') tone = kAmber;

        return Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
              color: kCard,
              border: Border.all(color: kBorderSoft),
              borderRadius: BorderRadius.circular(10)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(
                child: Text(
                    '${l['start_date']}${l['end_date'] != l['start_date'] ? " → ${l['end_date']}" : ""}',
                    style:
                        const TextStyle(color: kText, fontWeight: FontWeight.w500)),
              ),
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                decoration: BoxDecoration(
                    color: tone.withValues(alpha: 0.1),
                    borderRadius: BorderRadius.circular(99)),
                child: Text(status.toUpperCase(),
                    style: TextStyle(color: tone, fontSize: 10)),
              ),
            ]),
            const SizedBox(height: 4),
            Text(
                '${l['days']} day(s) · ${(l['leave_type'] as Map?)?['name'] ?? "—"}',
                style: const TextStyle(color: kMuted, fontSize: 11)),
            if (l['reason'] != null && l['reason'].toString().isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(l['reason'].toString(),
                    style:
                        const TextStyle(color: kSubText, fontSize: 12)),
              ),
            if (status == 'pending') ...[
              const SizedBox(height: 10),
              Row(children: [
                Expanded(
                  child: ElevatedButton(
                    onPressed: () => _showApproveSheet(l['id'] as int),
                    style: ElevatedButton.styleFrom(
                        backgroundColor: kEmerald,
                        padding: const EdgeInsets.symmetric(vertical: 8)),
                    child: const Text('Approve',
                        style: TextStyle(fontSize: 12)),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton(
                    onPressed: () => _rejectLeave(l['id'] as int),
                    style: OutlinedButton.styleFrom(
                        foregroundColor: kRose,
                        side: const BorderSide(color: kRose),
                        padding: const EdgeInsets.symmetric(vertical: 8)),
                    child: const Text('Reject',
                        style: TextStyle(fontSize: 12)),
                  ),
                ),
              ]),
            ],
          ]),
        );
      },
    );
  }

  Future<void> _showApproveSheet(int id) async {
    final cat = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: kCard,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (ctx) => Padding(
        padding: const EdgeInsets.all(16),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const Text('How should this be paid?',
              style: TextStyle(
                  color: kText, fontSize: 16, fontWeight: FontWeight.w600)),
          const SizedBox(height: 12),
          _markBtn('Auto (use monthly quota)', kIndigo,
              () => Navigator.pop(ctx, 'auto')),
          const SizedBox(height: 8),
          _markBtn('✓ Paid (no deduction)', kEmerald,
              () => Navigator.pop(ctx, 'paid')),
          const SizedBox(height: 8),
          _markBtn(
              '✗ Loss of Pay (full deduction)', kRose, () => Navigator.pop(ctx, 'lop')),
        ]),
      ),
    );
    if (cat != null) await _decideLeave(id, cat);
  }

  Widget _profileTab() {
    final emp = _profile?['data']?['employee'] as Map<String, dynamic>?;
    if (emp == null) {
      return const Center(child: Text('—', style: TextStyle(color: kSubText)));
    }
    final user = emp['user'] as Map<String, dynamic>?;

    // Probation status — computed from probation_end_date. Surfaced as
    // a coloured pill at the top of the profile so admin sees it at a
    // glance. Three states: confirmed (no badge), upcoming (green/
    // amber), overdue (rose).
    final probationLine = _probationLine(emp['probation_end_date']?.toString());

    return ListView(padding: const EdgeInsets.all(16), children: [
      if (probationLine != null) ...[
        probationLine,
        const SizedBox(height: 12),
      ],
      _kv('Name', user?['name']?.toString() ?? '—'),
      _kv('Code', emp['employee_code']?.toString() ?? '—'),
      _kv('Email', user?['email']?.toString() ?? '—'),
      _kv('Phone', user?['phone']?.toString() ?? '—'),
      _kv('Joining', emp['date_of_joining']?.toString() ?? '—'),
      _kv('Shift', emp['shift']?.toString() ?? '—'),
      _kv('Status', emp['status']?.toString() ?? '—'),
      _kv('Probation ends', emp['probation_end_date']?.toString() ?? 'Not on probation'),
      const SizedBox(height: 18),
      const Text('EMERGENCY CONTACT',
          style: TextStyle(
              color: kMuted, fontSize: 10, letterSpacing: 1.2,
              fontWeight: FontWeight.w600)),
      const SizedBox(height: 6),
      _kv('Name', emp['emergency_contact_name']?.toString() ?? 'Not set'),
      _kv('Phone', emp['emergency_contact_phone']?.toString() ?? 'Not set'),
      _kv('Relation', emp['emergency_contact_relation']?.toString() ?? 'Not set'),
    ]);
  }

  // Build a coloured probation pill, or null if no probation date set
  // or already cleared without being marked confirmed. Same colour
  // rules as web's ProbationBadge.
  Widget? _probationLine(String? endIso) {
    if (endIso == null || endIso.isEmpty) return null;
    final end = DateTime.tryParse(endIso);
    if (end == null) return null;
    final today = DateTime.now();
    final todayDate = DateTime(today.year, today.month, today.day);
    final endDate = DateTime(end.year, end.month, end.day);
    final days = endDate.difference(todayDate).inDays;

    Color bg, fg;
    String label;
    if (days < 0) {
      bg = const Color(0xFFFEE2E2);
      fg = const Color(0xFFB91C1C);
      label = 'Probation overdue by ${days.abs()} day${days.abs() == 1 ? '' : 's'}';
    } else if (days <= 7) {
      bg = const Color(0xFFFEF3C7);
      fg = const Color(0xFFB45309);
      label = 'Probation · $days day${days == 1 ? '' : 's'} left · review soon';
    } else {
      bg = const Color(0xFFD1FAE5);
      fg = const Color(0xFF047857);
      label = 'Probation · $days day${days == 1 ? '' : 's'} left';
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(label,
          style: TextStyle(
              color: fg, fontSize: 12, fontWeight: FontWeight.w600)),
    );
  }

  Widget _kv(String k, String v) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(children: [
        SizedBox(
            width: 90,
            child: Text(k.toUpperCase(),
                style: const TextStyle(
                    color: kMuted, fontSize: 10, letterSpacing: 1.1))),
        Expanded(
            child: Text(v,
                style: const TextStyle(color: kText, fontSize: 14))),
      ]),
    );
  }

  Widget _miniStat(String label, dynamic v, Color tone) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
          color: tone.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(99)),
      child: Text('$v $label',
          style: TextStyle(
              color: tone, fontSize: 10, fontWeight: FontWeight.w600)),
    );
  }

  int _decToInt(dynamic d) {
    if (d == null) return 0;
    return num.tryParse(d.toString())?.toInt() ?? 0;
  }
}

class _MarkPick {
  _MarkPick(this.status, this.reason);
  final String status;
  final String reason;
}
