import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart' as ul;

import '../api.dart';
import '../i18n.dart';

class ComplianceScreen extends StatefulWidget {
  const ComplianceScreen({super.key});
  @override
  State<ComplianceScreen> createState() => _ComplianceScreenState();
}

class _ComplianceScreenState extends State<ComplianceScreen> {
  bool _loading = true;
  String? _err;
  List<Map<String, dynamic>> _sections = [];
  String? _lastReviewed;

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
      final r = await Api.instance.get('/compliance');
      if (r is Map && r['data'] is Map) {
        final d = r['data'] as Map;
        _lastReviewed = d['last_reviewed']?.toString();
        _sections = ((d['sections'] as List?) ?? [])
            .cast<Map>()
            .map((m) => m.cast<String, dynamic>())
            .toList();
      } else {
        _sections = [];
      }
    } on ApiException catch (e) {
      _err = e.message;
    } catch (_) {
      _err = 'Could not load compliance info.';
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = I18n.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(t.tr('Compliance & Labour Law'))),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : _err != null
                ? ListView(
                    padding: const EdgeInsets.all(20),
                    children: [Text(_err!)])
                : ListView(
                    padding: const EdgeInsets.all(16),
                    children: [
                      Text(
                        t.tr(
                            'Plain-English summary of laws relevant to Indian SMBs. Hyperlinks point to the official source — verify before acting.'),
                        style: const TextStyle(
                            fontSize: 12, color: Colors.black54),
                      ),
                      if (_lastReviewed != null) ...[
                        const SizedBox(height: 4),
                        Text(
                          '${t.tr('Last reviewed')}: $_lastReviewed',
                          style: const TextStyle(
                              fontSize: 11, color: Colors.black45),
                        ),
                      ],
                      const SizedBox(height: 12),
                      ..._sections.map((s) => _Section(section: s)),
                    ],
                  ),
      ),
    );
  }
}

class _Section extends StatefulWidget {
  const _Section({required this.section});
  final Map<String, dynamic> section;
  @override
  State<_Section> createState() => _SectionState();
}

class _SectionState extends State<_Section> {
  @override
  Widget build(BuildContext context) {
    final s = widget.section;
    final title = s['title']?.toString() ?? '';
    final summary = s['summary']?.toString() ?? '';
    final bullets = ((s['bullets'] as List?) ?? [])
        .map((b) => b.toString())
        .toList();
    final sources = ((s['sources'] as List?) ?? [])
        .cast<Map>()
        .map((m) => m.cast<String, dynamic>())
        .toList();

    return Card(
      margin: const EdgeInsets.symmetric(vertical: 6),
      child: ExpansionTile(
        title: Text(title,
            style: const TextStyle(fontWeight: FontWeight.w600)),
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (summary.isNotEmpty)
                  Text(summary, style: const TextStyle(fontSize: 13)),
                if (bullets.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  ...bullets.map(
                    (b) => Padding(
                      padding: const EdgeInsets.symmetric(vertical: 2),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('•   '),
                          Expanded(
                              child: Text(b,
                                  style: const TextStyle(fontSize: 13))),
                        ],
                      ),
                    ),
                  ),
                ],
                if (sources.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  const Divider(),
                  const Text('OFFICIAL SOURCES',
                      style: TextStyle(
                          fontSize: 10,
                          color: Colors.black54,
                          letterSpacing: 1)),
                  const SizedBox(height: 4),
                  ...sources.map(
                    (src) => TextButton.icon(
                      onPressed: () async {
                        final u = Uri.tryParse(src['url']?.toString() ?? '');
                        if (u != null) {
                          await ul.launchUrl(u,
                              mode: ul.LaunchMode.externalApplication);
                        }
                      },
                      icon: const Icon(Icons.open_in_new, size: 14),
                      label: Text(
                        src['label']?.toString() ?? 'Source',
                        style: const TextStyle(fontSize: 12),
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
