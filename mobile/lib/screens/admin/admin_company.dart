import 'package:flutter/material.dart';

import '../../api.dart';
import '../../i18n.dart';

class AdminCompanyScreen extends StatefulWidget {
  const AdminCompanyScreen({super.key});
  @override
  State<AdminCompanyScreen> createState() => _AdminCompanyScreenState();
}

class _AdminCompanyScreenState extends State<AdminCompanyScreen> {
  bool _loading = true;
  bool _editing = false;
  bool _saving = false;
  String? _err;
  String? _info;
  Map<String, dynamic> _data = {};
  final Map<String, TextEditingController> _ctls = {};

  final _fields = const [
    ('name', 'Company name'),
    ('country', 'Country'),
    ('currency', 'Currency'),
    ('pan', 'PAN'),
    ('gstin', 'GSTIN'),
    ('morning_start_time', 'Kitchen AM / Tech / Ops — work start'),
    ('morning_late_after_time', 'Kitchen AM / Tech / Ops — late after'),
    ('evening_start_time', 'Kitchen PM — work start'),
    ('evening_late_after_time', 'Kitchen PM — late after'),
  ];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in _ctls.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _err = null;
      _info = null;
    });
    try {
      final r = await Api.instance.get('/company');
      _data = ((r is Map ? r['data'] : null) as Map?)?.cast<String, dynamic>() ?? {};
      for (final (k, _) in _fields) {
        _ctls.putIfAbsent(k, () => TextEditingController());
        _ctls[k]!.text = (_data[k] ?? '').toString();
      }
    } on ApiException catch (e) {
      _err = e.message;
    } catch (_) {
      _err = 'Could not load company.';
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _save() async {
    setState(() {
      _saving = true;
      _err = null;
      _info = null;
    });
    try {
      final body = <String, dynamic>{};
      for (final (k, _) in _fields) {
        body[k] = _ctls[k]?.text;
      }
      final r = await Api.instance.patch('/company', body: body);
      _data = ((r is Map ? r['data'] : null) as Map?)?.cast<String, dynamic>() ?? _data;
      _editing = false;
      _info = 'Saved.';
    } on ApiException catch (e) {
      _err = e.message;
    } catch (_) {
      _err = 'Save failed.';
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = I18n.of(context);
    return Scaffold(
      appBar: AppBar(
        title: Text(t.tr('Company settings')),
        actions: [
          if (!_loading && !_editing)
            TextButton(
              onPressed: () => setState(() => _editing = true),
              child: Text(t.tr('Edit')),
            ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  if (_info != null)
                    _banner(_info!, Colors.green, Icons.check_circle_outline),
                  if (_err != null)
                    _banner(_err!, Colors.red, Icons.error_outline),
                  const SizedBox(height: 6),
                  ..._fields.map((f) => _row(t, f.$1, f.$2)),
                  if (_editing) ...[
                    const SizedBox(height: 16),
                    Row(
                      children: [
                        Expanded(
                          child: FilledButton(
                            onPressed: _saving ? null : _save,
                            child: Text(
                                _saving ? t.tr('Loading…') : t.tr('Save')),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: OutlinedButton(
                            onPressed: () {
                              setState(() {
                                _editing = false;
                                _err = null;
                              });
                              _load();
                            },
                            child: Text(t.tr('Cancel')),
                          ),
                        ),
                      ],
                    ),
                  ],
                  const SizedBox(height: 24),
                  Text(
                    '${t.tr('URL slug')}: ${_data['slug'] ?? '—'}',
                    style: const TextStyle(fontSize: 11, color: Colors.black54),
                  ),
                ],
              ),
            ),
    );
  }

  Widget _row(I18n t, String key, String label) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(t.tr(label),
              style: const TextStyle(fontSize: 11, color: Colors.black54)),
          const SizedBox(height: 4),
          _editing
              ? TextField(
                  controller: _ctls[key],
                  decoration: const InputDecoration(
                    isDense: true,
                    border: OutlineInputBorder(),
                  ),
                )
              : Text(
                  (_data[key] ?? '—').toString(),
                  style: const TextStyle(
                      fontSize: 14, fontWeight: FontWeight.w600),
                ),
        ],
      ),
    );
  }

  Widget _banner(String msg, MaterialColor color, IconData icon) {
    return Container(
      margin: const EdgeInsets.symmetric(vertical: 4),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: color.shade50,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: color.shade200),
      ),
      child: Row(
        children: [
          Icon(icon, color: color.shade700, size: 18),
          const SizedBox(width: 8),
          Expanded(
              child: Text(msg,
                  style: TextStyle(color: color.shade800, fontSize: 12))),
        ],
      ),
    );
  }
}
