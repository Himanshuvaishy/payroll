import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../api.dart';
import '../auth.dart';
import '../helpers.dart';
import '../i18n.dart';
import '../theme.dart';

class DashboardScreen extends StatefulWidget {
  const DashboardScreen({super.key});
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
    final pay = (d['pay'] as Map?) ?? {};
    final today = (d['today'] as Map?) ?? {};
    final settings = (d['settings'] as Map?) ?? {};
    final sinceJoining = (d['since_joining'] as Map?) ?? {};
    final isOwner = d['owner'] == true;

    final lateHistory = (attendance['late_history'] as List?) ?? [];
    final absentHistory = (attendance['absent_history'] as List?) ?? [];
    final totalAbsentDays = attendance['total_absent_days']?.toString();

    final shift = (today['shift'] ?? settings['shift'] ?? 'morning').toString();
    final lateAfter = (today['late_after'] ?? settings['late_after_time'] ?? '—').toString();
    final activeCheckIn = today['active_check_in'];
    final isLate = today['is_late_today'] == true;
    final latest = pay['latest_payslip'] as Map?;
    // Live current-salary breakdown from the backend — surfaced so the
    // employee sees their up-to-date monthly pay even if last month's
    // payslip hasn't been regenerated against the new salary structure.
    final currentSalary = pay['current_salary'] as Map?;

    final joiningDate = sinceJoining['joining_date']?.toString();
    final workingDays = sinceJoining['working_days'] ?? 0;
    final daysWorked = sinceJoining['days_worked'] ?? 0;

    final isAdmin = me?.isAdmin == true;
    final pendingApprovals = (d['pending_approvals'] as List?) ?? [];

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(
            '${t.tr('Welcome back')}, ${(me?.name ?? '').split(' ').first}',
            style: const TextStyle(
                fontSize: 20, fontWeight: FontWeight.w700, color: kText),
          ),
          const SizedBox(height: 4),
          Text(
            isOwner
                ? t.tr("You manage payroll for your team — you're not on payroll yourself.")
                : (today['date']?.toString() ?? ''),
            style: const TextStyle(color: kSubText, fontSize: 12),
          ),
          const SizedBox(height: 16),

          // Top 4-tile grid (matches the web's employee dashboard).
          // For owners, show admin-focused tiles (approvals queue, employees,
          // pay runs, tax). For employees, show personal stats.
          if (isOwner)
            _ownerTiles(t, d, pendingApprovals.length)
          else
            _employeeTiles(t, joiningDate, daysWorked, workingDays,
                lateHistory, absentHistory, totalAbsentDays, latest,
                currentSalary, shift, lateAfter),

          // Expandable detail panels (only for employees, when a clickable
          // tile is active).
          if (!isOwner && _detail == 'late') ...[
            const SizedBox(height: 12),
            _LateDetailPanel(
              entries: lateHistory.cast<Map>().map((m) => m.cast<String, dynamic>()).toList(),
              lateAfter: lateAfter,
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
                    const SizedBox(width: 6),
                    _pill('${t.tr('cutoff')} $lateAfter', kAmber),
                  ]),
                  const SizedBox(height: 10),
                  if (activeCheckIn == null)
                    Text(t.tr("You haven't checked in yet."),
                        style: const TextStyle(color: kText, fontSize: 14))
                  else
                    Row(
                      children: [
                        Text(t.tr('Checked in at'),
                            style: const TextStyle(color: kText, fontSize: 14)),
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
                        t.tr('⚠ Late check-in — counted as a late mark this week and month.'),
                        style: const TextStyle(color: kAmber, fontSize: 11),
                      ),
                    ),
                  ],
                ],
              ),
            ),

          if (!isOwner) const SizedBox(height: 12),

          // Latest payslip — also hidden for owners.
          if (!isOwner)
            _card(
              title: t.tr('Latest payslip'),
              child: latest == null
                  ? Text(t.tr('No payslip generated yet.'),
                      style: const TextStyle(color: kSubText))
                  : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${latest['period_start']} → ${latest['period_end']}',
                          style: const TextStyle(color: kSubText, fontSize: 11)),
                      const SizedBox(height: 6),
                      Text(fmtRupees(num.parse(latest['net'].toString())),
                          style: const TextStyle(
                              color: kEmerald,
                              fontSize: 28,
                              fontWeight: FontWeight.w700)),
                      Text(t.tr('Net pay this month'),
                          style: const TextStyle(color: kSubText, fontSize: 11)),
                    ]),
            ),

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
    List lateHistory,
    List absentHistory,
    String? totalAbsentDays,
    Map? latest,
    Map? currentSalary,
    String shift,
    String lateAfter,
  ) {
    final tiles = <Widget>[];

    // Tile 1 — Days worked
    if (joiningDate != null) {
      tiles.add(_statTile(
        label: t.tr('Days worked'),
        value: '$daysWorked / $workingDays',
        sub: '${t.tr('since')} $joiningDate',
        tone: kEmerald,
      ));
    } else {
      tiles.add(_statTile(
        label: t.tr('Days worked'),
        value: '0 / 0',
        sub: t.tr('not started'),
        tone: kEmerald,
      ));
    }

    // Tile 2 — Late (always clickable; opens panel even when 0 so the
    // user can confirm there's no history rather than wondering if the
    // tile is broken).
    final lateCount = lateHistory.length;
    tiles.add(_statTile(
      label: t.tr('Late'),
      value: '$lateCount',
      sub: lateCount > 0 ? t.tr('Tap for reasons') : t.tr('Tap to view'),
      tone: lateCount > 0 ? kAmber : kMuted,
      onTap: () =>
          setState(() => _detail = _detail == 'late' ? null : 'late'),
      active: _detail == 'late',
    ));

    // Tile 3 — Absent / Leaves (always clickable, shows TOTAL DAYS)
    final absentRecords = absentHistory.length;
    final totalDaysNum = num.tryParse(totalAbsentDays ?? '0') ?? 0;
    tiles.add(_statTile(
      label: t.tr('Absent / Leaves'),
      value: '$totalDaysNum',
      sub: absentRecords > 0
          ? '$absentRecords ${t.tr('records')} · ${t.tr('Tap for reasons')}'
          : t.tr('Tap to view'),
      tone: absentRecords > 0 ? kRose : kMuted,
      onTap: () =>
          setState(() => _detail = _detail == 'absent' ? null : 'absent'),
      active: _detail == 'absent',
    ));

    // Tile 4 — Monthly net pay with hide/show toggle for privacy.
    // Prefer the LIVE current_salary breakdown over the frozen last
    // payslip so the employee sees the up-to-date salary.
    num? netAmount;
    if (currentSalary != null && currentSalary['monthly_net'] != null) {
      netAmount = num.tryParse(currentSalary['monthly_net'].toString());
    } else if (latest != null) {
      netAmount = num.tryParse(latest['net'].toString());
    }

    if (netAmount != null) {
      tiles.add(_NetPayTile(amount: netAmount, label: t.tr('Net pay')));
    } else {
      tiles.add(_statTile(
        label: t.tr('Shift'),
        value: shift.toUpperCase(),
        sub: '${t.tr('Late after')} $lateAfter',
        tone: kIndigo,
      ));
    }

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
    final approvalsSummary = d['approvals_summary'] as Map?;
    final total = approvalsSummary?['total'] ?? approvalsCount;
    final leaves = approvalsSummary?['leaves'] ?? 0;
    final lateReviews = approvalsSummary?['late_reviews'] ?? 0;
    final reimb = approvalsSummary?['reimbursements'] ?? 0;
    final subParts = <String>[];
    if (leaves > 0) subParts.add('$leaves ${t.tr('leave')}');
    if (lateReviews > 0) subParts.add('$lateReviews ${t.tr('late')}');
    if (reimb > 0) subParts.add('$reimb reimb.');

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
          tone: total > 0 ? kRose : kMuted,
        ),
        _statTile(
          label: t.tr('Employees'),
          value: '$empCount',
          sub: t.tr('active · manage team'),
          tone: kIndigo,
        ),
        _statTile(
          label: t.tr('Pay runs'),
          value: '—',
          sub: t.tr('generate payslips'),
          tone: kMuted,
        ),
        _statTile(
          label: t.tr('Tax projection'),
          value: '—',
          sub: t.tr('all employees'),
          tone: kMuted,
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
                  style: const TextStyle(
                      color: kMuted, fontSize: 10, letterSpacing: 1.1),
                ),
              ),
              if (onTap != null)
                Icon(active ? Icons.keyboard_arrow_up : Icons.chevron_right,
                    size: 16, color: kMuted),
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
                  style: const TextStyle(color: kSubText, fontSize: 10),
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
            final name = emp?['name'] ?? emp?['employee_code'] ?? '—';
            final leaveType = (a['leave_type'] as Map?)?['name'] ?? 'Leave';
            return Container(
              margin: const EdgeInsets.symmetric(vertical: 4),
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: kCard,
                border: Border.all(color: kBorderSoft),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('$name · $leaveType',
                      style: const TextStyle(
                          fontWeight: FontWeight.w600, fontSize: 13)),
                  Text(
                    '${a['start_date']} → ${a['end_date']} · ${a['days']} ${t.tr('day(s)')}',
                    style: const TextStyle(color: kSubText, fontSize: 11),
                  ),
                ],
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
        color: kBg,
        border: Border.all(color: kBorder),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title.toUpperCase(),
            style: const TextStyle(
                color: kMuted, fontSize: 10, letterSpacing: 1.2)),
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
    required this.lateAfter,
    required this.onClose,
  });

  final List<Map<String, dynamic>> entries;
  final String lateAfter;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final t = I18n.of(context);
    return Container(
      decoration: BoxDecoration(
        color: kCard,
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
                      Text(t.tr('Late check-ins'),
                          style: const TextStyle(
                              fontWeight: FontWeight.w700, fontSize: 15)),
                      Text(
                        '${entries.length} ${t.tr('record(s) since you joined · cutoff')} $lateAfter',
                        style:
                            const TextStyle(color: kSubText, fontSize: 11),
                      ),
                    ],
                  ),
                ),
                TextButton(
                  onPressed: onClose,
                  child: Text('${t.tr('Close')} ✕',
                      style: const TextStyle(fontSize: 11)),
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
                    child: Text(t.tr('No late marks yet.')),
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
                                    style: const TextStyle(
                                        color: kSubText, fontSize: 11)),
                                Text(
                                  '${t.tr('Reason')}: ${(l['late_reason']?.toString().isEmpty ?? true) ? '—' : l['late_reason']}',
                                  style: const TextStyle(
                                      color: kSubText, fontSize: 11),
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
        color: kCard,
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
                      Text(t.tr('Absences & leaves'),
                          style: const TextStyle(
                              fontWeight: FontWeight.w700, fontSize: 15)),
                      Text(
                        '${totalDays ?? 0} ${t.tr('day(s) across')} ${entries.length} ${t.tr('record(s) since you joined')}',
                        style: const TextStyle(color: kSubText, fontSize: 11),
                      ),
                    ],
                  ),
                ),
                TextButton(
                  onPressed: onClose,
                  child: Text('${t.tr('Close')} ✕',
                      style: const TextStyle(fontSize: 11)),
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
                    child: Text(t.tr('No absences yet.')),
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
                                        style: const TextStyle(
                                            color: kSubText, fontSize: 10)),
                                  ],
                                ),
                                Text(
                                  a['leave_type']?.toString() ?? 'Leave',
                                  style: const TextStyle(
                                      color: kSubText, fontSize: 11),
                                ),
                                Text(
                                  '${t.tr('Reason')}: ${(a['reason']?.toString().isEmpty ?? true) ? '—' : a['reason']}',
                                  style: const TextStyle(
                                      color: kSubText, fontSize: 11),
                                ),
                              ],
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 6, vertical: 2),
                            decoration: BoxDecoration(
                              color: (approved ? kRose : kMuted)
                                  .withValues(alpha: 0.15),
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(status,
                                style: TextStyle(
                                    color: approved ? kRose : kMuted,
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


/// Net Pay tile with an eye-icon toggle so the employee can hide the
/// salary number on the spot (useful when someone's looking at their
/// phone). The hidden/shown state is persisted in SharedPreferences
/// so the choice survives app restarts.
class _NetPayTile extends StatefulWidget {
  const _NetPayTile({required this.amount, required this.label});
  final num amount;
  final String label;

  @override
  State<_NetPayTile> createState() => _NetPayTileState();
}

class _NetPayTileState extends State<_NetPayTile> {
  static const _prefKey = 'amigo_hide_pay';
  bool _hidden = false;
  bool _loaded = false;

  @override
  void initState() {
    super.initState();
    _loadPref();
  }

  Future<void> _loadPref() async {
    final p = await SharedPreferences.getInstance();
    if (!mounted) return;
    setState(() {
      _hidden = p.getBool(_prefKey) ?? false;
      _loaded = true;
    });
  }

  Future<void> _toggle() async {
    final next = !_hidden;
    setState(() => _hidden = next);
    final p = await SharedPreferences.getInstance();
    await p.setBool(_prefKey, next);
  }

  @override
  Widget build(BuildContext context) {
    final palette = BoxDecoration(
      color: kEmerald.withValues(alpha: 0.08),
      border: Border.all(color: kEmerald.withValues(alpha: 0.3)),
      borderRadius: BorderRadius.circular(12),
    );

    return Container(
      decoration: palette,
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  widget.label.toUpperCase(),
                  style: const TextStyle(
                      color: kMuted, fontSize: 10, letterSpacing: 1.1),
                ),
              ),
              if (_loaded)
                InkWell(
                  onTap: _toggle,
                  borderRadius: BorderRadius.circular(20),
                  child: Padding(
                    padding: const EdgeInsets.all(4),
                    child: Icon(
                      _hidden ? Icons.visibility_off_outlined : Icons.visibility_outlined,
                      size: 16,
                      color: kEmerald,
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            _hidden ? '₹••••••' : fmtRupees(widget.amount),
            style: const TextStyle(
                color: kEmerald, fontSize: 20, fontWeight: FontWeight.w700),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    );
  }
}
