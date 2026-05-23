import 'package:flutter/material.dart';

import '../../api.dart';
import '../../theme.dart';

class AdminFinanceContactsScreen extends StatefulWidget {
  const AdminFinanceContactsScreen({super.key});
  @override
  State<AdminFinanceContactsScreen> createState() =>
      _AdminFinanceContactsScreenState();
}

class _AdminFinanceContactsScreenState
    extends State<AdminFinanceContactsScreen> {
  List<Map<String, dynamic>> _contacts = [];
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
      final r = await Api.instance.get('/finance-contacts');
      _contacts = ((r as Map)['data'] as List).cast<Map<String, dynamic>>();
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
      builder: (_) => const _ContactFormSheet(),
    );
    if (ok == true) await _load();
  }

  Future<void> _openEdit(Map<String, dynamic> c) async {
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _ContactFormSheet(initial: c),
    );
    if (ok == true) await _load();
  }

  Future<void> _toggleActive(Map<String, dynamic> c) async {
    try {
      await Api.instance.patch('/finance-contacts/${c['id']}',
          body: {'active': !(c['active'] as bool)});
      await _load();
    } on ApiException catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('Update failed: ${e.message}')));
    }
  }

  Future<void> _delete(Map<String, dynamic> c) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Remove "${c['name']}"?'),
        content: const Text('They will no longer receive approval messages.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(backgroundColor: kRose),
            child: const Text('Remove'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await Api.instance.delete('/finance-contacts/${c['id']}');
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
      appBar: AppBar(title: const Text('Finance contacts')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _openCreate,
        backgroundColor: kIndigo,
        icon: const Icon(Icons.add, color: Colors.white),
        label: const Text('Add contact', style: TextStyle(color: Colors.white)),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading && _contacts.isEmpty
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
                : ListView(
                    padding: const EdgeInsets.fromLTRB(12, 12, 12, 96),
                    children: [
                      Container(
                        padding: const EdgeInsets.all(12),
                        margin: const EdgeInsets.only(bottom: 12),
                        decoration: BoxDecoration(
                          color: kAmber.withValues(alpha: 0.12),
                          border:
                              Border.all(color: kAmber.withValues(alpha: 0.4)),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Text(
                          'When you approve a reimbursement, every active contact here gets a WhatsApp / SMS with the claim details so they can pay externally and confirm back.',
                          style: TextStyle(color: context.pSubText, fontSize: 12),
                        ),
                      ),
                      if (_contacts.isEmpty)
                        Padding(
                          padding: EdgeInsets.symmetric(vertical: 40),
                          child: Center(
                              child: Text('No finance contacts yet.',
                                  style: TextStyle(color: context.pSubText))),
                        )
                      else
                        ..._contacts.map((c) => Padding(
                              padding: const EdgeInsets.only(bottom: 8),
                              child: _contactCard(c),
                            )),
                    ],
                  ),
      ),
    );
  }

  Widget _contactCard(Map<String, dynamic> c) {
    final active = c['active'] as bool? ?? true;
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
                  Text(c['name'] as String,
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
                Text(c['phone'] as String,
                    style: TextStyle(
                        color: context.pSubText, fontSize: 12, fontFamily: 'monospace')),
              ],
            ),
          ),
          PopupMenuButton<String>(
            onSelected: (v) {
              if (v == 'edit') _openEdit(c);
              if (v == 'toggle') _toggleActive(c);
              if (v == 'delete') _delete(c);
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

class _ContactFormSheet extends StatefulWidget {
  const _ContactFormSheet({this.initial});
  final Map<String, dynamic>? initial;
  @override
  State<_ContactFormSheet> createState() => _ContactFormSheetState();
}

class _ContactFormSheetState extends State<_ContactFormSheet> {
  late final TextEditingController _name;
  late final TextEditingController _phone;
  bool _busy = false;
  String? _err;

  @override
  void initState() {
    super.initState();
    _name = TextEditingController(text: widget.initial?['name'] as String? ?? '');
    _phone = TextEditingController(text: widget.initial?['phone'] as String? ?? '');
  }

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _err = null;
    });
    try {
      final body = {
        'name': _name.text.trim(),
        'phone': _phone.text.trim(),
      };
      if (widget.initial == null) {
        await Api.instance.post('/finance-contacts', body: body);
      } else {
        await Api.instance
            .patch('/finance-contacts/${widget.initial!['id']}', body: body);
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
            Text(isEdit ? 'Edit contact' : 'New finance contact',
                style: TextStyle(
                    color: context.pText, fontSize: 18, fontWeight: FontWeight.w700)),
            const SizedBox(height: 12),
            TextField(
              controller: _name,
              decoration: const InputDecoration(
                  labelText: 'Name *', hintText: 'e.g. Arbaz Sheikh'),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _phone,
              keyboardType: TextInputType.phone,
              decoration: const InputDecoration(
                labelText: 'WhatsApp / SMS number *',
                hintText: '+91 98765 43210',
              ),
            ),
            const SizedBox(height: 6),
            Text('Include country code (+91 for India)',
                style: TextStyle(color: context.pMuted, fontSize: 11)),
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
                  child: Text(_busy ? 'Saving…' : (isEdit ? 'Save' : 'Add')),
                ),
              ),
            ]),
          ],
        ),
      ),
    );
  }
}
