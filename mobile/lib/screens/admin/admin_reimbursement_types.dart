import 'package:flutter/material.dart';

import '../../api.dart';
import '../../theme.dart';

class AdminReimbursementTypesScreen extends StatefulWidget {
  const AdminReimbursementTypesScreen({super.key});
  @override
  State<AdminReimbursementTypesScreen> createState() =>
      _AdminReimbursementTypesScreenState();
}

class _AdminReimbursementTypesScreenState
    extends State<AdminReimbursementTypesScreen> {
  List<Map<String, dynamic>> _types = [];
  bool _loading = true;
  String? _err;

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
      final r = await Api.instance.get('/reimbursement-types');
      _types = ((r as Map)['data'] as List).cast<Map<String, dynamic>>();
      setState(() => _loading = false);
    } on ApiException catch (e) {
      setState(() {
        _err = e.message;
        _loading = false;
      });
    }
  }

  Future<void> _openCreate() async {
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => const _TypeFormSheet(),
    );
    if (ok == true) await _load();
  }

  Future<void> _openEdit(Map<String, dynamic> t) async {
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _TypeFormSheet(initial: t),
    );
    if (ok == true) await _load();
  }

  Future<void> _toggleActive(Map<String, dynamic> t) async {
    try {
      await Api.instance.patch('/reimbursement-types/${t['id']}',
          body: {'active': !(t['active'] as bool)});
      await _load();
    } on ApiException catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('Update failed: ${e.message}')));
    }
  }

  Future<void> _delete(Map<String, dynamic> t) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Delete "${t['name']}"?'),
        content: const Text(
            'Existing claims using this type will keep working, but new claims won\'t see it.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(backgroundColor: kRose),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await Api.instance.delete('/reimbursement-types/${t['id']}');
      await _load();
    } on ApiException catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('Delete failed: ${e.message}')));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: context.pBg,
      appBar: AppBar(title: const Text('Reimbursement types')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _openCreate,
        backgroundColor: kIndigo,
        icon: const Icon(Icons.add, color: Colors.white),
        label: const Text('New type', style: TextStyle(color: Colors.white)),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading && _types.isEmpty
            ? const Center(child: CircularProgressIndicator())
            : _err != null
                ? ListView(padding: const EdgeInsets.all(24), children: [
                    const SizedBox(height: 60),
                    Center(child: Text(_err!, style: const TextStyle(color: kRoseDark))),
                    const SizedBox(height: 12),
                    Center(
                        child:
                            OutlinedButton(onPressed: _load, child: const Text('Retry'))),
                  ])
                : ListView.separated(
                    padding: const EdgeInsets.fromLTRB(12, 12, 12, 96),
                    itemCount: _types.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 8),
                    itemBuilder: (_, i) => _typeCard(_types[i]),
                  ),
      ),
    );
  }

  Widget _typeCard(Map<String, dynamic> t) {
    final active = t['active'] as bool? ?? true;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: context.pCard,
        border: Border.all(color: context.pBorderSoft),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(children: [
                  Text(t['name'] as String,
                      style: TextStyle(
                          color: context.pText, fontSize: 15, fontWeight: FontWeight.w600)),
                  const SizedBox(width: 8),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(
                      color: active
                          ? kEmerald.withValues(alpha: 0.14)
                          : context.pBorder.withValues(alpha: 0.4),
                      borderRadius: BorderRadius.circular(99),
                    ),
                    child: Text(active ? 'ACTIVE' : 'DISABLED',
                        style: TextStyle(
                            color: active ? kEmeraldDark : context.pSubText,
                            fontSize: 9,
                            fontWeight: FontWeight.w700,
                            letterSpacing: 0.6)),
                  ),
                ]),
                const SizedBox(height: 2),
                Text(t['code'] as String,
                    style: TextStyle(
                        color: context.pMuted, fontSize: 11, fontFamily: 'monospace')),
              ],
            ),
          ),
          PopupMenuButton<String>(
            onSelected: (v) {
              if (v == 'edit') _openEdit(t);
              if (v == 'toggle') _toggleActive(t);
              if (v == 'delete') _delete(t);
            },
            itemBuilder: (_) => [
              const PopupMenuItem(value: 'edit', child: Text('Edit')),
              PopupMenuItem(value: 'toggle', child: Text(active ? 'Disable' : 'Enable')),
              const PopupMenuItem(
                  value: 'delete',
                  child: Text('Delete', style: TextStyle(color: kRoseDark))),
            ],
          ),
        ],
      ),
    );
  }
}

class _TypeFormSheet extends StatefulWidget {
  const _TypeFormSheet({this.initial});
  final Map<String, dynamic>? initial;
  @override
  State<_TypeFormSheet> createState() => _TypeFormSheetState();
}

class _TypeFormSheetState extends State<_TypeFormSheet> {
  late final TextEditingController _name;
  late final TextEditingController _code;
  bool _busy = false;
  String? _err;

  @override
  void initState() {
    super.initState();
    _name = TextEditingController(text: widget.initial?['name'] as String? ?? '');
    _code = TextEditingController(text: widget.initial?['code'] as String? ?? '');
  }

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _err = null;
    });
    try {
      final body = {
        'name': _name.text.trim(),
        if (_code.text.trim().isNotEmpty) 'code': _code.text.trim(),
      };
      if (widget.initial == null) {
        await Api.instance.post('/reimbursement-types', body: body);
      } else {
        await Api.instance
            .patch('/reimbursement-types/${widget.initial!['id']}', body: body);
      }
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final isEdit = widget.initial != null;
    final media = MediaQuery.of(context);
    return Padding(
      padding: EdgeInsets.only(bottom: media.viewInsets.bottom),
      child: Container(
        decoration: BoxDecoration(
          color: context.pCard,
          borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        ),
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                width: 36,
                height: 4,
                decoration:
                    BoxDecoration(color: context.pBorder, borderRadius: BorderRadius.circular(99)),
              ),
            ),
            const SizedBox(height: 16),
            Text(isEdit ? 'Edit type' : 'New reimbursement type',
                style: TextStyle(
                    color: context.pText, fontSize: 18, fontWeight: FontWeight.w700)),
            const SizedBox(height: 12),
            TextField(
              controller: _name,
              decoration: const InputDecoration(
                  labelText: 'Name *', hintText: 'e.g. Training & Development'),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _code,
              decoration: const InputDecoration(
                labelText: 'Code (optional)',
                hintText: 'auto from name',
              ),
            ),
            if (_err != null) ...[
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                    color: kRose.withValues(alpha: 0.1),
                    border: Border.all(color: kRose.withValues(alpha: 0.4)),
                    borderRadius: BorderRadius.circular(10)),
                child: Text(_err!, style: const TextStyle(color: kRoseDark, fontSize: 12)),
              ),
            ],
            const SizedBox(height: 16),
            Row(children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: _busy ? null : () => Navigator.pop(context, false),
                  child: const Text('Cancel'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: ElevatedButton(
                  onPressed: _busy ? null : _submit,
                  child: Text(_busy ? 'Saving…' : (isEdit ? 'Save' : 'Create')),
                ),
              ),
            ]),
          ],
        ),
      ),
    );
  }
}
