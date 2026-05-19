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

// Document types employees can upload. Expanded 2026-05-19 to cover
// the Core Features brief — bank proof, offer letter, salary slip,
// and other ID proofs. Keep keys + labels in sync with the web's
// KIND_LABELS map at frontend/src/app/(app)/documents/page.tsx.
const _docTypes = <String, String>{
  'pan': 'PAN card',
  'aadhaar': 'Aadhaar',
  'bank': 'Bank passbook / Cancelled cheque',
  'offer': 'Offer letter',
  'salary': 'Previous salary slip',
  'id_proof': 'Other ID proof',
  'other': 'Other',
};

class _DocumentsScreenState extends State<DocumentsScreen> {
  bool _loading = true;
  bool _uploading = false;
  String? _err;
  List<Map<String, dynamic>> _docs = [];
  final _picker = ImagePicker();
  String _selectedType = 'pan';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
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
    final picked = await _picker.pickImage(
      source: ImageSource.gallery,
      imageQuality: 90,
    );
    if (picked == null) return;

    setState(() {
      _uploading = true;
      _err = null;
    });
    try {
      // Send both `kind` (machine code) and `title` (friendly label) so
      // the backend can store either; the web upload form does the same.
      final label = _docTypes[_selectedType] ?? _selectedType;
      await Api.instance.upload(
        '/documents',
        file: File(picked.path),
        fileField: 'file',
        fields: {
          'kind': _selectedType,
          'title': label,
        },
      );
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('$label uploaded.')),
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
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : Column(
                children: [
                  // Sticky upload card at the top — explains what to
                  // upload and asks for type before kicking off the
                  // file picker. Mirrors the web layout.
                  _uploadCard(t),
                  Expanded(
                    child: _err != null
                        ? ListView(
                            padding: const EdgeInsets.all(20),
                            children: [Text(_err!)],
                          )
                        : _docs.isEmpty
                            ? ListView(
                                padding: const EdgeInsets.all(20),
                                children: [
                                  Text(t.tr(
                                      'No documents yet. Pick a type above and tap Upload.')),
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
                ],
              ),
      ),
    );
  }

  // Upload card at the top of the documents page — type dropdown +
  // Upload button. Restricted to PAN / Aadhaar per Divya.
  Widget _uploadCard(I18n t) {
    return Container(
      padding: const EdgeInsets.all(14),
      margin: const EdgeInsets.fromLTRB(12, 12, 12, 4),
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: const Color(0xFFE2E8F0)),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            t.tr('Upload your PAN card and Aadhaar'),
            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 4),
          Text(
            t.tr(
                'Images (jpg / png / webp) or PDF up to 5 MB. Only PAN and Aadhaar are accepted.'),
            style: const TextStyle(fontSize: 11, color: Colors.black54),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: DropdownButtonFormField<String>(
                  value: _selectedType,
                  isDense: true,
                  decoration: InputDecoration(
                    labelText: t.tr('Document type'),
                    border: const OutlineInputBorder(),
                    contentPadding: const EdgeInsets.symmetric(
                        horizontal: 10, vertical: 8),
                  ),
                  items: _docTypes.entries
                      .map((e) => DropdownMenuItem(
                            value: e.key,
                            child: Text(e.value),
                          ))
                      .toList(),
                  onChanged: _uploading
                      ? null
                      : (v) {
                          if (v != null) setState(() => _selectedType = v);
                        },
                ),
              ),
              const SizedBox(width: 10),
              FilledButton.icon(
                onPressed: _uploading ? null : _upload,
                icon: const Icon(Icons.upload_file, size: 18),
                label: Text(_uploading ? t.tr('Loading…') : t.tr('Upload')),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
