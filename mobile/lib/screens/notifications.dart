import 'package:flutter/material.dart';

import '../api.dart';
import '../i18n.dart';
import '../theme.dart';

class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});
  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  bool _loading = true;
  String? _err;
  List<Map<String, dynamic>> _items = [];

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
      final r = await Api.instance.get('/notifications');
      _items = ((r is Map ? r['data'] : null) as List? ?? [])
          .cast<Map>()
          .map((m) => m.cast<String, dynamic>())
          .toList();
    } on ApiException catch (e) {
      _err = e.message;
    } catch (_) {
      _err = 'Could not load notifications.';
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _markAllRead() async {
    try {
      await Api.instance.post('/notifications/read-all');
      await _load();
    } catch (_) {}
  }

  Future<void> _markOne(int id) async {
    try {
      await Api.instance.post('/notifications/$id/read');
      await _load();
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final t = I18n.of(context);
    final unread = _items.where((n) => n['read_at'] == null).length;
    return Scaffold(
      appBar: AppBar(
        title: Text(t.tr('Notifications')),
        actions: [
          if (unread > 0)
            TextButton(
              onPressed: _markAllRead,
              child: Text(t.tr('Mark all read')),
            ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : _err != null
                ? ListView(
                    padding: const EdgeInsets.all(20),
                    children: [Text(_err!)])
                : _items.isEmpty
                    ? ListView(
                        padding: const EdgeInsets.all(20),
                        children: [
                          Text(t.tr('No notifications yet.')),
                        ],
                      )
                    : ListView.separated(
                        padding: const EdgeInsets.all(12),
                        itemCount: _items.length,
                        separatorBuilder: (_, __) =>
                            const SizedBox(height: 6),
                        itemBuilder: (_, i) {
                          final n = _items[i];
                          final read = n['read_at'] != null;
                          // Theme-aware colors. The old code hardcoded
                          // Colors.grey.shade50 for the read-card
                          // background + Colors.black54 for the date,
                          // which rendered as a glaring white card with
                          // near-invisible text in dark mode (Shashank
                          // 2026-05-27 repro). Now the card uses pCard
                          // and the text uses pText/pSubText/pMuted so it
                          // flips correctly. Read vs unread is conveyed by
                          // the border accent + font weight, not by a
                          // light-only background tint.
                          return Card(
                            elevation: 0,
                            color: context.pCard,
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12),
                              side: BorderSide(
                                color: read
                                    ? context.pBorderSoft
                                    : kIndigo.withValues(alpha: 0.55),
                                width: read ? 1 : 1.5,
                              ),
                            ),
                            child: ListTile(
                              onTap: read
                                  ? null
                                  : () => _markOne(n['id'] as int),
                              leading: Icon(
                                _iconFor(n['kind']?.toString()),
                                color: read ? context.pMuted : kIndigo,
                              ),
                              title: Text(
                                n['title']?.toString() ?? '',
                                style: TextStyle(
                                  color: read
                                      ? context.pSubText
                                      : context.pText,
                                  fontWeight: read
                                      ? FontWeight.normal
                                      : FontWeight.w700,
                                ),
                              ),
                              subtitle: Text(
                                n['body']?.toString() ?? '',
                                style: TextStyle(
                                  fontSize: 12,
                                  color: read
                                      ? context.pMuted
                                      : context.pSubText,
                                ),
                              ),
                              trailing: Text(
                                _shortDate(n['inserted_at']?.toString()),
                                style: TextStyle(
                                    fontSize: 10, color: context.pMuted),
                              ),
                            ),
                          );
                        },
                      ),
      ),
    );
  }

  IconData _iconFor(String? kind) => switch (kind) {
        'leave' => Icons.event_busy_outlined,
        'late_review' => Icons.warning_amber_outlined,
        'reimbursement' => Icons.receipt_long_outlined,
        'payslip' => Icons.payments_outlined,
        _ => Icons.notifications_outlined,
      };

  String _shortDate(String? iso) {
    if (iso == null) return '';
    try {
      final d = DateTime.parse(iso).toLocal();
      return '${d.day}/${d.month}';
    } catch (_) {
      return '';
    }
  }
}
