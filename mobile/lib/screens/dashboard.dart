import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../api.dart';
import '../auth.dart';
import '../i18n.dart';
import '../theme.dart';
import '../widgets/notification_permission_banner.dart';
import 'admin/admin_approvals.dart';
import 'admin/admin_employee_detail.dart';

class DashboardScreen extends StatefulWidget {
  /// Callback invoked when an owner taps one of the admin home tiles
  /// that maps to a bottom-nav destination (Daily / Employees / Claims
  /// / Pay Runs). HomeShell wires this to `setState(_idx = i)` so the
  /// user stays inside the shell instead of having a new route pushed
  /// on top.
  final void Function(int tabIndex)? onChangeTab;

  const DashboardScreen({super.key, this.onChangeTab});
  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  String? _err;
  // Mirrors the web's "detail" state — null means no expansion, "late"
  // and "absent" expand the corresponding detail panel under the tiles.
  String? _detail;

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
      final r = await Api.instance.get('/dashboard');
      setState(() {
        _data = r as Map<String, dynamic>;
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
    final t = I18n.of(context);
    final me = Auth.instance.me;
    if (_loading) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_err != null) {
      return Center(child: Text(_err!, style: const TextStyle(color: kRose)));
    }

    final d = (_data?['data'] as Map?) ?? {};
    final attendance = (d['attendance'] as Map?) ?? {};
    final today = (d['today'] as Map?) ?? {};
    final settings = (d['settings'] as Map?) ?? {};
    final sinceJoining = (d['since_joining'] as Map?) ?? {};
    final isOwner = d['owner'] == true;

    final lateHistory = (attendance['late_history'] as List?) ?? [];
    final absentHistory = (attendance['absent_history'] as List?) ?? [];
    final totalAbsentDays = attendance['total_absent_days']?.toString();
    final leave = (d['leave'] as Map?) ?? {};
    final upcomingLeaves = (leave['upcoming'] as List?) ?? [];

    // Holiday block — `today` is non-null iff today is a company
    // holiday. Drives the 🎉 banner so kitchen staff know not to
    // check in. `upcoming` is the next ~30 days for the planner.
    final holiday = (d['holiday'] as Map?) ?? const {};
    final todayHoliday = holiday['today'] as Map?;
    final upcomingHolidays = (holiday['upcoming'] as List?) ?? [];

    final shift = (today['shift'] ?? settings['shift'] ?? 'morning').toString();
    final lateAfter = (today['late_after'] ?? settings['late_after_time'] ?? '—').toString();
    final activeCheckIn = today['active_check_in'];
    final isLate = today['is_late_today'] == true;
    // Net pay / current_salary / latest payslip are intentionally NOT
    // surfaced on the employee home tab — per Divya, kitchen staff don't
    // need to see salary numbers on their landing screen. Admins see
    // those numbers on the My Pay tab. Unused `pay` reference removed.

    final joiningDate = sinceJoining['joining_date']?.toString();
    final workingDays = sinceJoining['working_days'] ?? 0;
    // days_worked is now the *trusted* count from the backend:
    // working_days minus filed leaves minus admin-marked absences.
    // Gap days default to "worked" — the app is new and forgetting to
    // check in shouldn't make an employee look absent on their own
    // dashboard. Raw check-in count surfaces in the subtitle.
    final daysWorked = sinceJoining['days_worked'] ?? 0;
    final leavesTaken = sinceJoining['leaves_taken'] ?? 0;
    final daysAbsentSinceJoin = sinceJoining['days_absent'] ?? 0;
    final daysCheckedIn = sinceJoining['days_checked_in'] ?? 0;

    final isAdmin = me?.isAdmin == true;
    final pendingApprovals = (d['pending_approvals'] as List?) ?? [];

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(
            '${t.tr('Hi')}, ${(me?.name ?? '').split(' ').first}',
            style: TextStyle(
                fontSize: 20, fontWeight: FontWeight.w700, color: context.pText),
          ),
          const SizedBox(height: 4),
          Text(
            isOwner
                ? t.tr("You run payroll for your team.")
                : (today['date']?.toString() ?? ''),
            style: TextStyle(color: context.pSubText, fontSize: 12),
          ),

          // Permission banner — only renders when push notifications
          // are off / not yet asked about. Quietly self-hides as
          // soon as the user enables them. See widget for the
          // dismiss logic.
          const NotificationPermissionBanner(),

          const SizedBox(height: 16),

          // Top tile grid (matches the web's employee dashboard).
          // For owners, show admin-focused tiles (approvals queue, employees,
          // pay runs, tax). For employees, show 3 personal stats — no
          // salary tile.
          if (isOwner)
            _ownerTiles(t, d, pendingApprovals.length)
          else
            _employeeTiles(t, joiningDate, daysWorked, workingDays,
                leavesTaken, daysAbsentSinceJoin, daysCheckedIn,
                lateHistory, absentHistory, totalAbsentDays, shift, lateAfter),

          // Expandable detail panels (only for employees, when a clickable
          // tile is active).
          if (!isOwner && _detail == 'late') ...[
            const SizedBox(height: 12),
            _LateDetailPanel(
              entries: lateHistory.cast<Map>().map((m) => m.cast<String, dynamic>()).toList(),
              onClose: () => setState(() => _detail = null),
            ),
          ],
          if (!isOwner && _detail == 'absent') ...[
            const SizedBox(height: 12),
            _AbsentDetailPanel(
              entries: absentHistory.cast<Map>().map((m) => m.cast<String, dynamic>()).toList(),
              totalDays: totalAbsentDays,
              onClose: () => setState(() => _detail = null),
            ),
          ],

          const SizedBox(height: 16),

          // Today card — hidden for owners (they're not on payroll).
          if (!isOwner)
            _card(
              title: t.tr('Today'),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(children: [
                    _pill('${shift.toUpperCase()} ${t.tr('shift')}', kIndigo),
                    // Cutoff time pill removed — tech team's cutoff is
                    // kept private per Divya, and showing it on the
                    // dashboard would expose it through the employee's
                    // own home tab.
                  ]),
                  const SizedBox(height: 10),
                  if (activeCheckIn == null)
                    Text(t.tr("You haven't checked in yet."),
                        style: TextStyle(color: context.pText, fontSize: 14))
                  else
                    Row(
                      children: [
                        Text(t.tr('Checked in at'),
                            style: TextStyle(color: context.pText, fontSize: 14)),
                        const SizedBox(width: 6),
                        Text(_fmtTime(activeCheckIn['check_in_at']),
                            style: TextStyle(
                              color: isLate ? kAmber : kEmerald,
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                            )),
                      ],
                    ),
                  if (isLate) ...[
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(
                        color: kAmber.withValues(alpha: 0.1),
                        border: Border.all(color: kAmber.withValues(alpha: 0.4)),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(
                        t.tr('You came late today.'),
                        style: const TextStyle(color: kAmber, fontSize: 11),
                      ),
                    ),
                  ],
                ],
              ),
            ),

          // Holiday banner — shown to everyone (admins + employees)
          // when today is a holiday declared on /admin/holidays.
          if (todayHoliday != null) ...[
            const SizedBox(height: 12),
            _holidayTodayCard(t, todayHoliday),
          ],

          // Upcoming holidays — compact list of the next few, shown
          // below the today-banner so staff can plan around them.
          if (upcomingHolidays.isNotEmpty) ...[
            const SizedBox(height: 12),
            _upcomingHolidaysCard(t, upcomingHolidays.cast<Map>()),
          ],

          // Upcoming leave banner — shows approved + pending leaves
          // that start today or later. Auto-disappears once the leave
          // ends (backend filters by end_date >= today).
          if (!isOwner && upcomingLeaves.isNotEmpty) ...[
            const SizedBox(height: 12),
            _upcomingLeaveCard(t, upcomingLeaves.cast<Map>()),
          ],

          // "Latest payslip" / Net Pay section removed for kitchen team
          // per Divya — they don't need salary info on the home tab.

          if (isAdmin && pendingApprovals.isNotEmpty) ...[
            const SizedBox(height: 12),
            _pendingApprovalsCard(t, pendingApprovals.cast<Map>()),
          ],
        ],
      ),
    );
  }

  Widget _employeeTiles(
    I18n t,
    String? joiningDate,
    dynamic daysWorked,
    dynamic workingDays,
    dynamic leavesTaken,
    dynamic daysAbsentSinceJoin,
    dynamic daysCheckedIn,
    List lateHistory,
    List absentHistory,
    String? totalAbsentDays,
    String shift,
    String lateAfter,
  ) {
    final tiles = <Widget>[];

    // Tile 1 — Days you worked. Subtitle explains the math so a low
    // raw check-in count doesn't read as "you were absent": we trust
    // gap days as worked unless a leave or admin-Absent marks them.
    if (joiningDate != null) {
      final leavesN = num.tryParse(leavesTaken.toString()) ?? 0;
      final absentN = num.tryParse(daysAbsentSinceJoin.toString()) ?? 0;
      final checkedInN = num.tryParse(daysCheckedIn.toString()) ?? 0;
      final workingN = num.tryParse(workingDays.toString()) ?? 0;
      final parts = <String>['${t.tr('since')} $joiningDate'];
      if (leavesN > 0) parts.add('$leavesN ${t.tr('leave')}');
      if (absentN > 0) parts.add('$absentN ${t.tr('absent')}');
      if (leavesN == 0 && absentN == 0 && checkedInN < workingN) {
        parts.add(t.tr('no leaves filed'));
      }
      tiles.add(_statTile(
        label: t.tr('Days you worked'),
        value: '$daysWorked / $workingDays',
        sub: parts.join(' · '),
        tone: kEmerald,
      ));
    } else {
      tiles.add(_statTile(
        label: t.tr('Days you worked'),
        value: '0 / 0',
        sub: t.tr('not started'),
        tone: kEmerald,
      ));
    }

    // Tile 2 — Late days (always clickable; opens panel even when 0 so
    // the user can confirm there's no history rather than wondering if
    // the tile is broken).
    final lateCount = lateHistory.length;
    tiles.add(_statTile(
      label: t.tr('Days late'),
      value: '$lateCount',
      sub: lateCount > 0 ? t.tr('Tap to see why') : t.tr('Tap to open'),
      tone: lateCount > 0 ? kAmber : context.pMuted,
      onTap: () =>
          setState(() => _detail = _detail == 'late' ? null : 'late'),
      active: _detail == 'late',
    ));

    // Tile 3 — Absent / Leaves (always clickable, shows TOTAL DAYS).
    // Label kept as "Absent / Leaves" per Divya — see the matching
    // comment on the web dashboard.
    final absentRecords = absentHistory.length;
    final totalDaysNum = num.tryParse(totalAbsentDays ?? '0') ?? 0;
    tiles.add(_statTile(
      label: t.tr('Absent / Leaves'),
      value: '$totalDaysNum',
      sub: absentRecords > 0
          ? '$absentRecords ${t.tr('records')} · ${t.tr('Tap for reasons')}'
          : t.tr('Tap to view'),
      tone: absentRecords > 0 ? kRose : context.pMuted,
      onTap: () =>
          setState(() => _detail = _detail == 'absent' ? null : 'absent'),
      active: _detail == 'absent',
    ));

    // 3 tiles total for plain employees — Net Pay tile removed per Divya.
    // Layout: 2-column grid → 3rd tile spans full width on its row,
    // which a GridView.count handles automatically by wrapping. We bump
    // childAspectRatio slightly so the 2nd-row single tile doesn't look
    // stretched. Shift info moves into the "Today" card below.
    return GridView.count(
      crossAxisCount: 2,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      crossAxisSpacing: 10,
      mainAxisSpacing: 10,
      childAspectRatio: 1.55,
      children: tiles,
    );
  }

  Widget _ownerTiles(I18n t, Map d, int approvalsCount) {
    final empCount = d['employee_count'] ?? 0;
    final pendingApprovals = (d['pending_approvals'] as List?) ?? const [];
    // Use the raw pending-approvals list count for the tile rather than
    // approvals_summary.total — the summary is dismiss-filtered (an
    // admin can hide notifications without acting on them) so it can
    // read 0 even while the strip below shows pending items. Mobile
    // has no dismiss UI; raw count keeps tile + strip in sync.
    final total = pendingApprovals.length;
    // Backend tags each row with a `kind` discriminator; pre-2026-05-18
    // payloads omit it for leave rows, so treat missing kind as "leave".
    final leaves = pendingApprovals
        .where((a) => a['kind'] == 'leave' || a['kind'] == null)
        .length;
    final lateReviews =
        pendingApprovals.where((a) => a['kind'] == 'late_check_in').length;
    final reimb =
        pendingApprovals.where((a) => a['kind'] == 'reimbursement').length;
    final subParts = <String>[];
    if (leaves > 0) subParts.add('$leaves ${t.tr('leave')}');
    if (lateReviews > 0) subParts.add('$lateReviews ${t.tr('late')}');
    if (reimb > 0) subParts.add('$reimb reimb.');

    // Tab indices in HomeShell when admin is signed in. Keep in sync
    // with the `tabs` list in home_shell.dart.
    const int tabEmployees = 2;
    const int tabPayRuns = 4;

    // Approvals queue now lands on a dedicated approvals screen that
    // mirrors the web /admin/approvals page — leaves + late check-ins
    // + reimbursements with inline Approve/Reject. Always tappable so
    // the admin can sanity-check "0 pending" too.
    Future<void> openApprovals() async {
      await Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => const AdminApprovalsScreen()),
      );
      if (mounted) _load();
    }

    return GridView.count(
      crossAxisCount: 2,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      crossAxisSpacing: 10,
      mainAxisSpacing: 10,
      childAspectRatio: 1.55,
      children: [
        _statTile(
          label: t.tr('Approvals queue'),
          value: '$total',
          sub: subParts.isEmpty ? t.tr('company-wide') : subParts.join(' · '),
          tone: total > 0 ? kRose : context.pMuted,
          onTap: openApprovals,
        ),
        _statTile(
          label: t.tr('Employees'),
          value: '$empCount',
          sub: t.tr('active · manage team'),
          tone: kIndigo,
          onTap: widget.onChangeTab == null
              ? null
              : () => widget.onChangeTab!(tabEmployees),
        ),
        _statTile(
          label: t.tr('Pay runs'),
          value: '—',
          sub: t.tr('generate payslips'),
          tone: context.pMuted,
          onTap: widget.onChangeTab == null
              ? null
              : () => widget.onChangeTab!(tabPayRuns),
        ),
        _statTile(
          label: t.tr('Tax projection'),
          value: '—',
          sub: t.tr('all employees'),
          tone: context.pMuted,
          // Tax has no bottom-nav tab — push it as a route. The screen
          // already supports the admin/owner view internally.
          onTap: () => context.push('/tax'),
        ),
      ],
    );
  }

  Widget _statTile({
    required String label,
    required String value,
    String? sub,
    required Color tone,
    VoidCallback? onTap,
    bool active = false,
  }) {
    final palette = active
        ? const BoxDecoration() // overridden below
        : BoxDecoration(
            color: tone.withValues(alpha: 0.08),
            border: Border.all(color: tone.withValues(alpha: 0.3)),
            borderRadius: BorderRadius.circular(12),
          );

    final activePalette = BoxDecoration(
      color: kIndigo.withValues(alpha: 0.12),
      border: Border.all(color: kIndigo, width: 2),
      borderRadius: BorderRadius.circular(12),
    );

    final child = Padding(
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  label.toUpperCase(),
                  style: TextStyle(
                      color: context.pMuted, fontSize: 10, letterSpacing: 1.1),
                ),
              ),
              if (onTap != null)
                Icon(active ? Icons.keyboard_arrow_up : Icons.chevron_right,
                    size: 16, color: context.pMuted),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            value,
            style: TextStyle(
                color: tone, fontSize: 20, fontWeight: FontWeight.w700),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          if (sub != null)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text(sub,
                  style: TextStyle(color: context.pSubText, fontSize: 10),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis),
            ),
        ],
      ),
    );

    final container = Container(
      decoration: active ? activePalette : palette,
      child: child,
    );

    if (onTap != null) {
      return InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: container,
      );
    }
    return container;
  }

  /// Banner shown on the employee home tab for leaves that haven't
  /// happened yet (end_date >= today). Status badge tells them whether
  /// the manager has decided. Tapping a row could open the leave
  /// detail page in future; for now it's read-only.
  Widget _upcomingLeaveCard(I18n t, List<Map> leaves) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: kIndigo.withValues(alpha: 0.06),
        border: Border.all(color: kIndigo.withValues(alpha: 0.35)),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Icon(Icons.beach_access, color: kIndigo, size: 18),
            const SizedBox(width: 8),
            Text(
              t.tr('Your upcoming leave'),
              style: TextStyle(
                color: kIndigo,
                fontSize: 13,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.3,
              ),
            ),
          ]),
          const SizedBox(height: 10),
          ...leaves.map((l) {
            final start = l['start_date']?.toString() ?? '';
            final end = l['end_date']?.toString();
            final dateLabel = (end != null && end != start)
                ? '$start → $end'
                : start;
            final days = l['days']?.toString() ?? '1';
            final approved = l['status'] == 'approved';
            final type = l['leave_type']?.toString() ?? t.tr('Leave');
            return Container(
              margin: const EdgeInsets.only(bottom: 6),
              padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
              decoration: BoxDecoration(
                color: context.pCard,
                border: Border.all(color: context.pBorderSoft),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Row(children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '$type · $dateLabel',
                        style: TextStyle(
                          color: context.pText,
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      Text(
                        '$days ${t.tr('day')}${num.tryParse(days) != null && num.parse(days) > 1 ? 's' : ''}',
                        style:
                            TextStyle(color: context.pSubText, fontSize: 11),
                      ),
                    ],
                  ),
                ),
                Container(
                  padding: const EdgeInsets.symmetric(
                      horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: (approved ? kEmerald : kAmber)
                        .withValues(alpha: 0.15),
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    approved
                        ? t.tr('Approved').toUpperCase()
                        : t.tr('Waiting').toUpperCase(),
                    style: TextStyle(
                      color: approved ? kEmerald : kAmber,
                      fontSize: 9,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 1,
                    ),
                  ),
                ),
              ]),
            );
          }),
        ],
      ),
    );
  }

  /// 🎉 Today-is-a-holiday banner. Drives the same UX as the web
  /// dashboard banner — shown to admins + employees alike when
  /// admin has declared today a holiday on /admin/holidays.
  Widget _holidayTodayCard(I18n t, Map h) {
    final name = h['name']?.toString() ?? t.tr('Holiday');
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: kAmber.withValues(alpha: 0.10),
        border: Border.all(color: kAmber.withValues(alpha: 0.45)),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('🎉', style: TextStyle(fontSize: 24)),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${t.tr('Today is a holiday')} — $name',
                  style: TextStyle(
                    color: context.pText,
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  t.tr('Declared by your admin. No check-in needed.'),
                  style: TextStyle(color: context.pSubText, fontSize: 12),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  /// Compact "Upcoming holidays" pill row. Helps staff plan around
  /// declared days off — shows the next ~5 dates from the dashboard
  /// payload. Empty list is filtered upstream so this only renders
  /// when there's at least one holiday in the next 30 days.
  Widget _upcomingHolidaysCard(I18n t, List<Map> holidays) {
    final shown = holidays.take(5).toList();
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: context.pCard,
        border: Border.all(color: context.pBorder),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            t.tr('Upcoming holidays'),
            style: TextStyle(
              color: context.pSubText,
              fontSize: 11,
              letterSpacing: 0.8,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: shown.map((h) {
              final name = h['name']?.toString() ?? '—';
              final date = h['date']?.toString() ?? '';
              return Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: BoxDecoration(
                  color: kAmber.withValues(alpha: 0.10),
                  border: Border.all(color: kAmber.withValues(alpha: 0.4)),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  '$name · $date',
                  style: TextStyle(color: context.pText, fontSize: 11),
                ),
              );
            }).toList(),
          ),
        ],
      ),
    );
  }

  Widget _pendingApprovalsCard(I18n t, List<Map> approvals) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: kAmber.withValues(alpha: 0.08),
        border: Border.all(color: kAmber.withValues(alpha: 0.4)),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${t.tr('Pending approvals')} (${approvals.length})',
            style: TextStyle(
              color: kAmber,
              fontWeight: FontWeight.w700,
              fontSize: 14,
            ),
          ),
          const SizedBox(height: 8),
          ...approvals.take(5).map((a) {
            final emp = a['employee'] as Map?;
            final empId = emp?['id'];
            final name = emp?['name']?.toString() ?? emp?['employee_code']?.toString() ?? '—';
            final leaveType = (a['leave_type'] as Map?)?['name'] ?? 'Leave';
            // Tap → open the employee's detail screen on the Leaves
            // tab (index 1) so the admin lands directly on the
            // Approve/Reject buttons for the pending row. Falls back
            // to no-op if the employee id wasn't returned for some
            // reason (defensive — backend always sends it).
            return InkWell(
              onTap: empId is int
                  ? () async {
                      await Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (_) => AdminEmployeeDetailScreen(
                            employeeId: empId,
                            name: name,
                            initialTab: 1,
                          ),
                        ),
                      );
                      // Reload home so the approved/rejected row
                      // disappears from the pending list.
                      if (mounted) _load();
                    }
                  : null,
              borderRadius: BorderRadius.circular(8),
              child: Container(
                margin: const EdgeInsets.symmetric(vertical: 4),
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: context.pCard,
                  border: Border.all(color: context.pBorderSoft),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Row(children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('$name · $leaveType',
                            style: const TextStyle(
                                fontWeight: FontWeight.w600, fontSize: 13)),
                        Text(
                          '${a['start_date']} → ${a['end_date']} · ${a['days']} ${t.tr('day(s)')}',
                          style: TextStyle(color: context.pSubText, fontSize: 11),
                        ),
                      ],
                    ),
                  ),
                  Icon(Icons.chevron_right, size: 18, color: context.pMuted),
                ]),
              ),
            );
          }),
        ],
      ),
    );
  }

  Widget _card({required String title, required Widget child}) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        // Theme-aware so the card lifts on dark mode instead of
        // showing as a bright white block on the slate-900 page bg.
        color: context.pCard,
        border: Border.all(color: context.pBorderSoft),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title.toUpperCase(),
            style: TextStyle(
                color: context.pMuted, fontSize: 10, letterSpacing: 1.2)),
        const SizedBox(height: 8),
        child,
      ]),
    );
  }

  Widget _pill(String text, Color tone) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.15),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(text,
          style: TextStyle(color: tone, fontSize: 10, letterSpacing: 1.1)),
    );
  }

  String _fmtTime(dynamic isoStr) {
    if (isoStr == null) return '—';
    final dt = DateTime.tryParse(isoStr.toString());
    if (dt == null) return isoStr.toString();
    final local = dt.toLocal();
    return DateFormat('h:mm a').format(local);
  }
}

class _LateDetailPanel extends StatelessWidget {
  const _LateDetailPanel({
    required this.entries,
    required this.onClose,
  });

  final List<Map<String, dynamic>> entries;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final t = I18n.of(context);
    return Container(
      decoration: BoxDecoration(
        color: context.pCard,
        border: Border.all(color: kIndigo.withValues(alpha: 0.5)),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.all(14),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(t.tr('Days you came late'),
                          style: const TextStyle(
                              fontWeight: FontWeight.w700, fontSize: 15)),
                      Text(
                        '${entries.length} ${t.tr('time(s) since you joined')}',
                        style:
                            TextStyle(color: context.pSubText, fontSize: 11),
                      ),
                    ],
                  ),
                ),
                // Round close button — was a plain text "Close ✕" that
                // looked broken; now an obvious tappable circle.
                Material(
                  color: context.pBorderSoft,
                  shape: const CircleBorder(),
                  child: InkWell(
                    onTap: onClose,
                    customBorder: const CircleBorder(),
                    child: Padding(
                      padding: EdgeInsets.all(6),
                      child: Icon(Icons.close, size: 16, color: context.pSubText),
                    ),
                  ),
                ),
              ],
            ),
          ),
          const Divider(height: 1),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 320),
            child: entries.isEmpty
                ? Padding(
                    padding: const EdgeInsets.all(20),
                    child: Text(t.tr('You have not come late yet.')),
                  )
                : ListView.separated(
                    shrinkWrap: true,
                    padding: const EdgeInsets.all(12),
                    itemCount: entries.length,
                    separatorBuilder: (_, __) => const Divider(height: 12),
                    itemBuilder: (_, i) {
                      final l = entries[i];
                      final dt =
                          DateTime.tryParse(l['check_in_at']?.toString() ?? '');
                      final tStr = dt == null
                          ? '—'
                          : DateFormat('h:mm a').format(dt.toLocal());
                      return Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(l['work_date']?.toString() ?? '',
                                    style: const TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 13)),
                                Text('${t.tr('Checked in at')} $tStr',
                                    style: TextStyle(
                                        color: context.pSubText, fontSize: 11)),
                                Text(
                                  '${t.tr('Why')}: ${(l['late_reason']?.toString().isEmpty ?? true) ? '—' : l['late_reason']}',
                                  style: TextStyle(
                                      color: context.pSubText, fontSize: 11),
                                ),
                              ],
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 6, vertical: 2),
                            decoration: BoxDecoration(
                              color: kAmber.withValues(alpha: 0.15),
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(t.tr('Late'),
                                style: TextStyle(
                                    color: kAmber,
                                    fontSize: 9,
                                    letterSpacing: 1)),
                          ),
                        ],
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }
}

class _AbsentDetailPanel extends StatelessWidget {
  const _AbsentDetailPanel({
    required this.entries,
    required this.totalDays,
    required this.onClose,
  });

  final List<Map<String, dynamic>> entries;
  final String? totalDays;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final t = I18n.of(context);
    return Container(
      decoration: BoxDecoration(
        color: context.pCard,
        border: Border.all(color: kIndigo.withValues(alpha: 0.5)),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.all(14),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(t.tr('Days you took off'),
                          style: const TextStyle(
                              fontWeight: FontWeight.w700, fontSize: 15)),
                      Text(
                        '${totalDays ?? 0} ${t.tr('day(s) over')} ${entries.length} ${t.tr('time(s) since you joined')}',
                        style: TextStyle(color: context.pSubText, fontSize: 11),
                      ),
                    ],
                  ),
                ),
                // Round close button — same style as the Days-late panel.
                Material(
                  color: context.pBorderSoft,
                  shape: const CircleBorder(),
                  child: InkWell(
                    onTap: onClose,
                    customBorder: const CircleBorder(),
                    child: Padding(
                      padding: EdgeInsets.all(6),
                      child: Icon(Icons.close, size: 16, color: context.pSubText),
                    ),
                  ),
                ),
              ],
            ),
          ),
          const Divider(height: 1),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 320),
            child: entries.isEmpty
                ? Padding(
                    padding: const EdgeInsets.all(20),
                    child: Text(t.tr('You have not taken any days off yet.')),
                  )
                : ListView.separated(
                    shrinkWrap: true,
                    padding: const EdgeInsets.all(12),
                    itemCount: entries.length,
                    separatorBuilder: (_, __) => const Divider(height: 12),
                    itemBuilder: (_, i) {
                      final a = entries[i];
                      final start = a['start_date']?.toString() ?? '';
                      final end = a['end_date']?.toString();
                      final dateLabel = (end != null && end != start)
                          ? '$start → $end'
                          : start;
                      final days = a['days']?.toString() ?? '1';
                      final status =
                          (a['status']?.toString() ?? 'approved').toUpperCase();
                      final approved = a['status'] == 'approved';
                      return Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Flexible(
                                      child: Text(dateLabel,
                                          style: const TextStyle(
                                              fontWeight: FontWeight.w600,
                                              fontSize: 13)),
                                    ),
                                    const SizedBox(width: 6),
                                    Text(
                                        '$days ${t.tr('day')}${num.parse(days) > 1 ? 's' : ''}',
                                        style: TextStyle(
                                            color: context.pSubText, fontSize: 10)),
                                  ],
                                ),
                                Text(
                                  a['leave_type']?.toString() ?? 'Leave',
                                  style: TextStyle(
                                      color: context.pSubText, fontSize: 11),
                                ),
                                Text(
                                  '${t.tr('Why')}: ${(a['reason']?.toString().isEmpty ?? true) ? '—' : a['reason']}',
                                  style: TextStyle(
                                      color: context.pSubText, fontSize: 11),
                                ),
                              ],
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 6, vertical: 2),
                            decoration: BoxDecoration(
                              color: (approved ? kRose : context.pMuted)
                                  .withValues(alpha: 0.15),
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(status,
                                style: TextStyle(
                                    color: approved ? kRose : context.pMuted,
                                    fontSize: 9,
                                    letterSpacing: 1)),
                          ),
                        ],
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }
}

// The _NetPayTile widget that used to live here was removed when Divya
// asked us to hide salary numbers from the kitchen team's home tab.
// Admins/owners still see salary on the My Pay tab.
