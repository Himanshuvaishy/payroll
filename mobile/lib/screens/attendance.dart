import 'dart:io';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:table_calendar/table_calendar.dart';

import '../api.dart';
import '../auth.dart';
import '../i18n.dart';
import '../theme.dart';
import 'leave_apply.dart';

class AttendanceScreen extends StatefulWidget {
  const AttendanceScreen({super.key});
  @override
  State<AttendanceScreen> createState() => _AttendanceScreenState();
}

class _AttendanceScreenState extends State<AttendanceScreen> {
  Map<String, dynamic>? _status;
  Map<String, dynamic>? _profile;
  int? _employeeId;
  bool _loading = true;
  String? _err;
  bool _busy = false;

  DateTime _focused = DateTime.now();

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
      final st = await Api.instance.get('/attendance/status');
      final me = await Api.instance.get('/employees/me');
      final empId = (me as Map<String, dynamic>)['data']['id'] as int;
      final m = '${_focused.year}-${_focused.month.toString().padLeft(2, '0')}';
      final prof =
          await Api.instance.get('/employees/$empId/profile?month=$m');
      setState(() {
        _status = st as Map<String, dynamic>;
        _profile = prof as Map<String, dynamic>;
        _employeeId = empId;
        _loading = false;
      });
    } on ApiException catch (e) {
      setState(() {
        _err = e.message;
        _loading = false;
      });
    }
  }

  Future<void> _check(String kind) async {
    setState(() => _busy = true);
    try {
      // 1. Permissions
      var locPerm = await Geolocator.checkPermission();
      if (locPerm == LocationPermission.denied) {
        locPerm = await Geolocator.requestPermission();
      }
      if (locPerm == LocationPermission.denied ||
          locPerm == LocationPermission.deniedForever) {
        throw 'Location permission required.';
      }

      // 2. Selfie
      final picker = ImagePicker();
      final shot = await picker.pickImage(
        source: ImageSource.camera,
        preferredCameraDevice: CameraDevice.front,
        imageQuality: 70,
        maxWidth: 1080,
      );
      if (shot == null) {
        setState(() => _busy = false);
        return;
      }

      // 3. Location
      final pos = await Geolocator.getCurrentPosition(
        locationSettings:
            const LocationSettings(accuracy: LocationAccuracy.high),
      ).timeout(const Duration(seconds: 20));

      // 4. Submit
      final fields = <String, String>{
        'latitude': pos.latitude.toString(),
        'longitude': pos.longitude.toString(),
        'accuracy': pos.accuracy.toString(),
      };

      dynamic resp;
      try {
        resp = await Api.instance.upload(
          '/attendance/check-${kind == "in" ? "in" : "out"}',
          file: File(shot.path),
          fileField: 'selfie',
          fields: fields,
        );
      } on ApiException catch (e) {
        // Late check-in flow — backend asks for a reason. Show picker
        // and retry with `late_reason` included.
        if (e.code == 'window_closed' || e.code == 'needs_reason' ||
            (e.message.toLowerCase().contains('reason') ||
                e.message.toLowerCase().contains('window'))) {
          if (!mounted) return;
          final reason = await _askReason();
          if (reason == null) {
            setState(() => _busy = false);
            return;
          }
          resp = await Api.instance.upload(
            '/attendance/check-${kind == "in" ? "in" : "out"}',
            file: File(shot.path),
            fileField: 'selfie',
            fields: {...fields, 'late_reason': reason},
          );
        } else {
          rethrow;
        }
      }

      // If the check-in was flagged for admin review, surface a popup
      // with admin contact info so the employee knows who to ping.
      if (resp is Map<String, dynamic> && resp['needs_review'] == true) {
        final admins = (resp['admins'] as List?)?.cast<Map<String, dynamic>>() ?? [];
        if (mounted) {
          await _showPendingReviewDialog(admins);
        }
      }

      await _load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString())),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _showPendingReviewDialog(
      List<Map<String, dynamic>> admins) async {
    return showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) {
        return AlertDialog(
          backgroundColor: kCard,
          shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(16)),
          titlePadding: EdgeInsets.zero,
          contentPadding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
          title: Container(
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 14),
            decoration: BoxDecoration(
              color: kAmber.withValues(alpha: 0.12),
              borderRadius: const BorderRadius.vertical(top: Radius.circular(16)),
              border: Border(bottom: BorderSide(color: kAmber.withValues(alpha: 0.3))),
            ),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  color: kAmber.withValues(alpha: 0.25),
                  shape: BoxShape.circle,
                ),
                child: const Icon(Icons.access_time_filled,
                    color: kAmberDark, size: 20),
              ),
              const SizedBox(width: 12),
              const Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('Late check-in recorded',
                      style: TextStyle(
                          color: kAmberDark,
                          fontSize: 15,
                          fontWeight: FontWeight.w600)),
                  SizedBox(height: 2),
                  Text(
                      'Your attendance is logged and pending admin review.',
                      style: TextStyle(color: kAmberDark, fontSize: 11)),
                ]),
              ),
            ]),
          ),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            const Align(
              alignment: Alignment.centerLeft,
              child: Text(
                  'If you have any questions, please reach out to your admin:',
                  style: TextStyle(color: kSubText, fontSize: 12)),
            ),
            const SizedBox(height: 10),
            ...admins.map((a) {
              final name = (a['name'] as String?) ?? '(admin)';
              final phone = a['phone'] as String?;
              final email = a['email'] as String?;
              return Container(
                margin: const EdgeInsets.only(bottom: 8),
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: kBg,
                  border: Border.all(color: kBorderSoft),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(name,
                          style: const TextStyle(
                              color: kText,
                              fontSize: 13,
                              fontWeight: FontWeight.w600)),
                      const SizedBox(height: 3),
                      if (phone != null && phone.isNotEmpty)
                        Text('📞 $phone',
                            style: const TextStyle(
                                color: kIndigo, fontSize: 12)),
                      if (email != null && email.isNotEmpty)
                        Text('✉️ $email',
                            style: const TextStyle(
                                color: kIndigo, fontSize: 12)),
                      if ((phone == null || phone.isEmpty) &&
                          (email == null || email.isEmpty))
                        const Text('no contact details',
                            style: TextStyle(color: kMuted, fontSize: 11)),
                    ]),
              );
            }),
          ]),
          actions: [
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Got it'),
              ),
            ),
          ],
        );
      },
    );
  }

  Future<String?> _askReason() async {
    final chips = const [
      'Traffic / vehicle issue',
      'Public transport delay',
      'Family emergency',
      'Health / unwell',
      'Other',
    ];
    String? selected;
    final ctrl = TextEditingController();
    return showDialog<String>(
      context: context,
      builder: (ctx) {
        return StatefulBuilder(builder: (ctx, set) {
          return AlertDialog(
            backgroundColor: kBg,
            title: const Text('Late check-in', style: TextStyle(color: kAmber)),
            content: Column(mainAxisSize: MainAxisSize.min, children: [
              const Text(
                  "You're past your shift window. Add a reason — admin will review.",
                  style: TextStyle(color: kSubText, fontSize: 12)),
              const SizedBox(height: 12),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: chips.map((c) {
                  final active = c == selected;
                  return ChoiceChip(
                    label: Text(c, style: const TextStyle(fontSize: 11)),
                    selected: active,
                    onSelected: (_) => set(() => selected = c),
                  );
                }).toList(),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: ctrl,
                maxLines: 2,
                decoration: InputDecoration(
                  hintText: selected == 'Other' ? 'Tell us more *' : 'Add a note',
                ),
              ),
            ]),
            actions: [
              TextButton(
                  onPressed: () => Navigator.pop(ctx, null),
                  child: const Text('Cancel')),
              ElevatedButton(
                onPressed: () {
                  if (selected == null) return;
                  if (selected == 'Other' && ctrl.text.trim().isEmpty) return;
                  final reason = (selected == 'Other' || selected == null)
                      ? ctrl.text.trim()
                      : '$selected${ctrl.text.trim().isEmpty ? "" : " — ${ctrl.text.trim()}"}';
                  Navigator.pop(ctx, reason);
                },
                child: const Text('Submit'),
              ),
            ],
          );
        });
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_err != null && _employeeId == null) {
      return Center(child: Text(_err!, style: const TextStyle(color: kRose)));
    }

    final active = _status?['data']?['active'];
    final isOwner = Auth.instance.me?.isOwner == true;

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.all(16), children: [
        if (!isOwner) _clockCard(active),
        const SizedBox(height: 16),
        if (!isOwner && _profile != null) _attendanceSummary(),
        if (!isOwner && _profile != null) const SizedBox(height: 16),
        if (_employeeId != null) _calendar(),
        const SizedBox(height: 16),
        _leaveBtn(),
      ]),
    );
  }

  /// Mirrors the web's "My attendance summary" card — 5 "This month" tiles
  /// and 4 "Lifetime" tiles, each with an info icon that opens a quick
  /// explanation in a bottom-sheet (the mobile-friendly equivalent of the
  /// web's hover tooltip).
  Widget _attendanceSummary() {
    final t = I18n.of(context);
    final lifetime = _profile?['data']?['lifetime'] as Map? ?? {};
    final stats = _profile?['data']?['stats'] as Map? ?? {};

    final doj = lifetime['date_of_joining']?.toString() ?? '—';

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [
            kIndigo.withValues(alpha: 0.08),
            Colors.white,
          ],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        border: Border.all(color: kIndigo.withValues(alpha: 0.3)),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  t.tr('My attendance summary'),
                  style: TextStyle(
                    color: kIndigo,
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              Text('${t.tr('Joined')} $doj',
                  style: const TextStyle(fontSize: 10, color: kSubText)),
            ],
          ),
          const SizedBox(height: 10),

          // This-month label
          Text(t.tr('THIS MONTH'),
              style: const TextStyle(
                  fontSize: 9, color: kMuted, letterSpacing: 1.2)),
          const SizedBox(height: 6),
          _summaryGrid([
            _SummaryItem(
              label: t.tr('Present'),
              value: '${stats['present'] ?? 0}',
              tone: kEmerald,
              info: t.tr(
                  'Days you checked in this month and admin approved as a full day.'),
            ),
            _SummaryItem(
              label: t.tr('Half-day'),
              value: '${stats['half_day'] ?? 0}',
              tone: kAmber,
              info: t.tr(
                  'Days counted as half — either you left early or admin downgraded a late check-in.'),
            ),
            _SummaryItem(
              label: t.tr('Absent'),
              value: '${stats['absent'] ?? 0}',
              tone: kRose,
              info: t.tr(
                  'Days admin marked you absent (no check-in, no approved leave).'),
            ),
            _SummaryItem(
              label: t.tr('Pending'),
              value: '${stats['pending_review'] ?? 0}',
              tone: kAmber,
              info: t.tr(
                  'Late check-ins this month that are still waiting for admin to decide.'),
            ),
            _SummaryItem(
              label: t.tr('Leave days'),
              value: '${_decToInt(stats['leave_days'])}',
              tone: kIndigo,
              info: t.tr(
                  'Total leave days you applied for this month (approved + pending).'),
            ),
          ]),

          const SizedBox(height: 16),
          Text(t.tr('LIFETIME'),
              style: const TextStyle(
                  fontSize: 9, color: kMuted, letterSpacing: 1.2)),
          const SizedBox(height: 6),
          _summaryGrid([
            _SummaryItem(
              label: t.tr('Days worked'),
              value: '${lifetime['total_days_worked'] ?? 0}',
              tone: kEmerald,
              info: t.tr(
                  'Every approved full day you\'ve checked in since joining.'),
            ),
            _SummaryItem(
              label: t.tr('Leaves taken'),
              value:
                  '${_decToInt(lifetime['total_leaves_taken'])} ${t.tr('days')}',
              tone: kIndigo,
              info: t.tr(
                  'Total days off you\'ve taken since joining — only approved leaves.'),
            ),
            _SummaryItem(
              label: t.tr('Half-days'),
              value: '${lifetime['total_half_days'] ?? 0}',
              tone: kAmber,
              info: t.tr('Every half-day on record since you joined.'),
            ),
            _SummaryItem(
              label: t.tr('Late marks'),
              value: '${lifetime['total_late_days'] ?? 0}',
              tone: (lifetime['total_late_days'] ?? 0) > 0 ? kRose : kMuted,
              info: t.tr(
                  'Every check-in after your shift\'s late cutoff (08:00 IST for morning/tech/ops; 14:15 IST for evening).'),
            ),
          ]),
        ],
      ),
    );
  }

  Widget _summaryGrid(List<_SummaryItem> items) {
    return GridView.count(
      crossAxisCount: 2,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      crossAxisSpacing: 8,
      mainAxisSpacing: 8,
      childAspectRatio: 2.4,
      children: items.map((it) => _summaryTile(it)).toList(),
    );
  }

  Widget _summaryTile(_SummaryItem it) {
    return Container(
      padding: const EdgeInsets.fromLTRB(10, 8, 6, 8),
      decoration: BoxDecoration(
        color: it.tone.withValues(alpha: 0.08),
        border: Border.all(color: it.tone.withValues(alpha: 0.3)),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  it.label.toUpperCase(),
                  style: TextStyle(
                    color: it.tone,
                    fontSize: 9,
                    letterSpacing: 1,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              InkWell(
                onTap: () => _showInfo(it.label, it.info),
                customBorder: const CircleBorder(),
                child: Container(
                  width: 16,
                  height: 16,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(
                        color: it.tone.withValues(alpha: 0.7), width: 1),
                  ),
                  child: Center(
                    child: Text('i',
                        style: TextStyle(
                            color: it.tone.withValues(alpha: 0.8),
                            fontSize: 9,
                            fontWeight: FontWeight.w700)),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 2),
          Text(
            it.value,
            style: TextStyle(
                color: it.tone, fontSize: 16, fontWeight: FontWeight.w700),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    );
  }

  void _showInfo(String label, String info) {
    showModalBottomSheet(
      context: context,
      builder: (ctx) => Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  width: 24,
                  height: 24,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(color: kIndigo),
                  ),
                  child: const Center(
                    child: Text('i',
                        style: TextStyle(
                            color: kIndigo,
                            fontSize: 13,
                            fontWeight: FontWeight.w700)),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(label,
                      style: const TextStyle(
                          fontWeight: FontWeight.w700, fontSize: 16)),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Text(info, style: const TextStyle(fontSize: 13)),
            const SizedBox(height: 16),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: () => Navigator.of(ctx).pop(),
                child: const Text('OK'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _clockCard(dynamic active) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: kBg,
        border: Border.all(color: kBorder),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('TODAY',
            style:
                TextStyle(color: kMuted, fontSize: 10, letterSpacing: 1.2)),
        const SizedBox(height: 8),
        Text(
          active == null
              ? "You haven't checked in yet."
              : active['check_out_at'] == null
                  ? 'Checked in. Don\'t forget to check out.'
                  : 'Done for the day.',
          style: const TextStyle(color: kText, fontSize: 14),
        ),
        const SizedBox(height: 14),
        Row(children: [
          Expanded(
            child: ElevatedButton.icon(
              icon: const Icon(Icons.login),
              label: Text(_busy ? 'Working…' : 'Check In'),
              onPressed: _busy ||
                      (active != null && active['check_out_at'] == null)
                  ? null
                  : () => _check('in'),
              style: ElevatedButton.styleFrom(backgroundColor: kEmerald),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: ElevatedButton.icon(
              icon: const Icon(Icons.logout),
              label: const Text('Check Out'),
              onPressed: _busy ||
                      active == null ||
                      active['check_out_at'] != null
                  ? null
                  : () => _check('out'),
              style: ElevatedButton.styleFrom(backgroundColor: kRose),
            ),
          ),
        ]),
      ]),
    );
  }

  Widget _calendar() {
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

    return Container(
      padding: const EdgeInsets.all(8),
      decoration: BoxDecoration(
        color: kBg,
        border: Border.all(color: kBorder),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(8, 8, 8, 0),
          child: Row(children: [
            Text('My calendar', style: const TextStyle(color: kText, fontWeight: FontWeight.w600)),
            const Spacer(),
            _miniStat('Present', stats['present'] ?? 0, kEmerald),
            const SizedBox(width: 6),
            _miniStat('Absent', stats['absent'] ?? 0, kRose),
            const SizedBox(width: 6),
            _miniStat('Leave', _decToInt(stats['leave_days']), kViolet),
          ]),
        ),
        TableCalendar(
          firstDay: DateTime(2024, 1, 1),
          lastDay: DateTime.now().add(const Duration(days: 365)),
          focusedDay: _focused,
          onPageChanged: (d) {
            _focused = d;
            _load();
          },
          headerStyle: const HeaderStyle(
            formatButtonVisible: false,
            titleCentered: true,
            titleTextStyle: TextStyle(color: kText, fontWeight: FontWeight.w600),
            leftChevronIcon: Icon(Icons.chevron_left, color: kSubText),
            rightChevronIcon: Icon(Icons.chevron_right, color: kSubText),
          ),
          daysOfWeekStyle: const DaysOfWeekStyle(
            weekdayStyle: TextStyle(color: kMuted, fontSize: 11),
            weekendStyle: TextStyle(color: kMuted, fontSize: 11),
          ),
          calendarBuilders: CalendarBuilders(
            defaultBuilder: (ctx, day, _) {
              return _cell(day, logsByDate, leaves, inRange);
            },
            outsideBuilder: (ctx, day, _) {
              return Center(
                  child: Text('${day.day}',
                      style: const TextStyle(color: Color(0xFF334155))));
            },
            todayBuilder: (ctx, day, _) {
              final inner = _cell(day, logsByDate, leaves, inRange);
              return Container(
                margin: const EdgeInsets.all(2),
                decoration: BoxDecoration(
                  border: Border.all(color: kIndigoSoft, width: 1.5),
                  borderRadius: BorderRadius.circular(6),
                ),
                child: inner,
              );
            },
          ),
        ),
      ]),
    );
  }

  Widget _cell(DateTime day, Map<String, dynamic> logsByDate, List<dynamic> leaves,
      bool Function(DateTime, dynamic) inRange) {
    final dateKey = DateFormat('yyyy-MM-dd').format(day);
    final log = logsByDate[dateKey];
    final onLeave = leaves.firstWhere(
      (l) =>
          ((l as Map)['status'] == 'approved' || l['status'] == 'pending') &&
          inRange(day, l),
      orElse: () => null,
    );

    Color color = kSubText;
    if (onLeave != null) {
      color = kRose;
    } else if (log != null) {
      switch (log['review_status']) {
        case 'approved':
          color = kEmerald;
          break;
        case 'half_day':
          color = kAmber;
          break;
        case 'absent':
          color = kRose;
          break;
        case 'pending':
          color = kAmber;
          break;
      }
    } else if (day.weekday == DateTime.sunday) {
      color = kMuted;
    } else if (day.isAfter(DateTime.now())) {
      color = kMuted;
    }

    return Center(
      child: Text('${day.day}',
          style: TextStyle(color: color, fontWeight: FontWeight.w600)),
    );
  }

  Widget _miniStat(String label, dynamic value, Color tone) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.15),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text('$value $label',
          style: TextStyle(color: tone, fontSize: 10, fontWeight: FontWeight.w600)),
    );
  }

  int _decToInt(dynamic d) {
    if (d == null) return 0;
    return num.tryParse(d.toString())?.toInt() ?? 0;
  }

  Widget _leaveBtn() {
    return SizedBox(
      width: double.infinity,
      child: OutlinedButton.icon(
        icon: const Icon(Icons.event_note),
        label: const Text('Apply for leave'),
        onPressed: () async {
          final ok = await Navigator.push<bool>(context,
              MaterialPageRoute(builder: (_) => const LeaveApplyScreen()));
          if (ok == true) _load();
        },
        style: OutlinedButton.styleFrom(
          padding: const EdgeInsets.symmetric(vertical: 14),
          side: const BorderSide(color: kBorder),
          foregroundColor: kIndigoSoft,
        ),
      ),
    );
  }
}

/// Internal value-object describing one of the 9 summary tiles on the
/// employee attendance page.
class _SummaryItem {
  const _SummaryItem({
    required this.label,
    required this.value,
    required this.tone,
    required this.info,
  });

  final String label;
  final String value;
  final Color tone;
  final String info;
}
