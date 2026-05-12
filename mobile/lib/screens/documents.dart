import 'dart:io';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart' as ul;

import '../api.dart';
import '../i18n.dart';

class DocumentsScreen extends StatefulWidget {
  const DocumentsScreen({super.key});
  @override
  State<DocumentsScreen> createState() => _DocumentsScreenState();
}

class _DocumentsScreenState extends State<DocumentsScreen> {
  bool _loading = true;
  bool _uploading = false;
  String? _err;
  List<Map<String, dynamic>> _docs = [];
  final _picker = ImagePicker();
  final _titleCtl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _titleCtl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _err = null;
    });
    try {
      final r = await Api.instance.get('/documents');
      _docs = ((r is Map ? r['data'] : null) as List? ?? [])
          .cast<Map>()
          .map((m) => m.cast<String, dynamic>())
          .toList();
    } on ApiException catch (e) {
      _err = e.message;
    } catch (_) {
      _err = 'Could not load documents.';
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _upload() async {
    final picked = await _picker.pickImage(source: ImageSource.gallery);
    if (picked == null) return;

    final title = await _askTitle();
    if (title == null || title.trim().isEmpty) return;

    setState(() {
      _uploading = true;
      _err = null;
    });
    try {
      await Api.instance.upload(
        '/documents',
        file: File(picked.path),
        fileField: 'file',
        fields: {'title': title.trim()},
      );
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Document uploaded.')),
        );
      }
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } catch (_) {
      setState(() => _err = 'Upload failed.');
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Future<String?> _askTitle() async {
    _titleCtl.clear();
    return showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Title this document'),
        content: TextField(
          controller: _titleCtl,
          autofocus: true,
          decoration: const InputDecoration(
            hintText: 'e.g. PAN card, Aadhaar, offer letter',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(null),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(_titleCtl.text),
            child: const Text('Upload'),
          ),
        ],
      ),
    );
  }

  Future<void> _delete(int id) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete this document?'),
        content: const Text('This cannot be undone.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (ok != true) return;

    try {
      await Api.instance.post('/documents/$id', body: {}, auth: true);
    } catch (_) {
      // The web uses DELETE — fall back to a direct DELETE if POST fails.
      try {
        await _deleteViaHttp(id);
      } catch (e) {
        if (mounted) {
          ScaffoldMessenger.of(context)
              .showSnackBar(SnackBar(content: Text('Delete failed: $e')));
        }
        return;
      }
    }
    await _load();
  }

  Future<void> _deleteViaHttp(int id) async {
    // Quick inline DELETE since api.dart doesn't expose one.
    final token = await Api.instance.token();
    final slug = await Api.instance.companySlug();
    final headers = <String, String>{};
    if (token != null) headers['Authorization'] = 'Bearer $token';
    if (slug != null) headers['X-Company-Slug'] = slug;
    final res = await HttpClient()
        .deleteUrl(Uri.parse('$apiBase/documents/$id'))
        .then((req) {
      headers.forEach((k, v) => req.headers.set(k, v));
      return req.close();
    });
    if (res.statusCode >= 300) throw 'HTTP ${res.statusCode}';
  }

  @override
  Widget build(BuildContext context) {
    final t = I18n.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(t.tr('Documents'))),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _uploading ? null : _upload,
        icon: const Icon(Icons.upload_file),
        label: Text(_uploading ? t.tr('Loading…') : t.tr('Upload')),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : _err != null
                ? ListView(
                    padding: const EdgeInsets.all(20),
                    children: [Text(_err!)])
                : _docs.isEmpty
                    ? ListView(
                        padding: const EdgeInsets.all(20),
                        children: [
                          Text(t.tr(
                              'No documents yet. Tap Upload to add your first.')),
                        ],
                      )
                    : ListView.separated(
                        padding: const EdgeInsets.all(16),
                        itemCount: _docs.length,
                        separatorBuilder: (_, __) =>
                            const SizedBox(height: 8),
                        itemBuilder: (_, i) {
                          final d = _docs[i];
                          final title = d['title']?.toString() ?? 'Untitled';
                          final url = d['url']?.toString();
                          final created = d['inserted_at']?.toString() ?? '';
                          return Card(
                            child: ListTile(
                              leading: const Icon(Icons.description_outlined),
                              title: Text(title,
                                  style: const TextStyle(
                                      fontWeight: FontWeight.w600)),
                              subtitle: Text(
                                created.split('T').first,
                                style: const TextStyle(fontSize: 11),
                              ),
                              trailing: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  if (url != null)
                                    IconButton(
                                      tooltip: t.tr('Download'),
                                      icon: const Icon(Icons.open_in_new),
                                      onPressed: () async {
                                        final u = Uri.tryParse(
                                            url.startsWith('http')
                                                ? url
                                                : 'https://payroll.amigo.gg$url');
                                        if (u != null) {
                                          await ul.launchUrl(u,
                                              mode: ul.LaunchMode
                                                  .externalApplication);
                                        }
                                      },
                                    ),
                                  IconButton(
                                    tooltip: t.tr('Delete'),
                                    icon: const Icon(Icons.delete_outline),
                                    onPressed: () =>
                                        _delete(d['id'] as int),
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
      ),
    );
  }
}
