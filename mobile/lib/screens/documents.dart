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

// Document types employees can upload. Keep keys + labels in sync
// with the web's KIND_LABELS map at
// frontend/src/app/(app)/documents/page.tsx.
//
// Trimmed 2026-06-03:
//   - removed id_proof + tech_cert from the picker (legacy rows still
//     render with the friendly labels below if the backend returns
//     them, but employees can't pick those for new uploads)
//   - renamed offer + experience labels for clarity
//
// `_selectableKinds` drives BOTH the dropdown render AND the auto-
// advance after successful upload. Order matches the verification-
// document HR template flow.
const _docTypes = <String, String>{
  'pan': 'PAN card',
  'aadhaar': 'Aadhaar',
  'bank': 'Bank passbook / Cancelled cheque',
  'resume': 'Resume / CV',
  'tenth': '10th Certificate',
  'twelfth': '12th Certificate',
  'degree': 'Degree / Diploma Certificate',
  'internship': 'Internship Certificate',
  'ojt': 'OJT (On-the-Job Training) Certificate',
  'offer': 'Offer Letter / Joining Letter from Previous Employer',
  'salary': 'Previous salary slip',
  'experience': 'Experience Letter(s)',
  'other': 'Other',
  // Legacy kinds — kept here so any old rows already in the DB still
  // get a friendly title, but excluded from _selectableKinds below so
  // new uploads can't pick them.
  'id_proof': 'Other ID proof (Voter / DL / Passport)',
  'tech_cert': 'Technical Certification',
};

const _selectableKinds = <String>[
  'pan',
  'aadhaar',
  'bank',
  'resume',
  'tenth',
  'twelfth',
  'degree',
  'internship',
  'ojt',
  'offer',
  'salary',
  'experience',
  'other',
];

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

  // Walk `_selectableKinds` after the just-uploaded kind and pick the
  // first one the employee hasn't filed yet. Skips "other" since it's
  // a catch-all, not a checklist item. Wraps from the end of the list
  // back to the start so an out-of-order uploader (e.g. did Resume
  // first) still lands on the next missing slot.
  String _nextKindAfterUpload(String justUploaded) {
    final have = <String>{for (final d in _docs) d['kind']?.toString() ?? ''};
    have.add(justUploaded);
    final startIdx = _selectableKinds.indexOf(justUploaded);
    for (var step = 1; step <= _selectableKinds.length; step++) {
      final idx = (startIdx + step) % _selectableKinds.length;
      final candidate = _selectableKinds[idx];
      if (candidate == 'other') continue;
      if (!have.contains(candidate)) return candidate;
    }
    return 'other';
  }

  Future<void> _upload() async {
    final picked = await _picker.pickImage(
      source: ImageSource.gallery,
      imageQuality: 90,
    );
    if (picked == null) return;

    final uploadedKind = _selectedType;
    final uploadedLabel = _docTypes[uploadedKind] ?? uploadedKind;

    setState(() {
      _uploading = true;
      _err = null;
    });
    try {
      // Send both `kind` (machine code) and `title` (friendly label) so
      // the backend can store either; the web upload form does the same.
      await Api.instance.upload(
        '/documents',
        file: File(picked.path),
        fileField: 'file',
        fields: {
          'kind': uploadedKind,
          'title': uploadedLabel,
        },
      );

      // Reload BEFORE picking the next slot so _nextKindAfterUpload
      // sees the fresh upload + every other doc already on file.
      await _load();

      final nextKind = _nextKindAfterUpload(uploadedKind);
      final missing = _selectableKinds
          .where((k) =>
              k != 'other' &&
              !_docs.any((d) => d['kind']?.toString() == k))
          .toList();

      if (mounted) {
        setState(() {
          _selectedType = missing.isEmpty ? 'other' : nextKind;
        });
        final snackText = missing.isEmpty
            ? '✓ Uploaded $uploadedLabel. All documents on file — thanks!'
            : '✓ Uploaded $uploadedLabel. Next: ${_docTypes[nextKind] ?? nextKind}';
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(snackText),
            duration: const Duration(seconds: 4),
          ),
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
            t.tr('Upload your verification documents'),
            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 4),
          Text(
            t.tr(
                'Images (jpg / png / webp) or PDF up to 5 MB. The picker jumps to the next document automatically after each upload.'),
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
                  items: _selectableKinds.map((k) {
                    final done = _docs
                        .any((d) => d['kind']?.toString() == k);
                    final label = _docTypes[k] ?? k;
                    return DropdownMenuItem(
                      value: k,
                      child: Text(done ? '✓ $label' : label),
                    );
                  }).toList(),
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
