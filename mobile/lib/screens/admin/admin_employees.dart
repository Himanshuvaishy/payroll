import 'package:flutter/material.dart';

import '../../api.dart';
import '../../theme.dart';
import 'admin_employee_detail.dart';
import 'admin_invite.dart';

class AdminEmployeesScreen extends StatefulWidget {
  const AdminEmployeesScreen({super.key});
  @override
  State<AdminEmployeesScreen> createState() => _AdminEmployeesScreenState();
}

class _AdminEmployeesScreenState extends State<AdminEmployeesScreen> {
  List<Map<String, dynamic>> _items = [];
  bool _loading = true;
  String _search = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final r = await Api.instance.get('/employees');
      _items = ((r as Map)['data'] as List).cast<Map<String, dynamic>>();
    } catch (_) {
      _items = [];
    }
    setState(() => _loading = false);
  }

  List<Map<String, dynamic>> get _filtered {
    final q = _search.trim().toLowerCase();
    final active = _items.where((e) => e['status'] == 'active').toList();
    if (q.isEmpty) return active;
    return active.where((e) {
      final name = (e['user']?['name'] ?? '').toString().toLowerCase();
      final code = (e['employee_code'] ?? '').toString().toLowerCase();
      final phone = (e['user']?['phone'] ?? '').toString().toLowerCase();
      return name.contains(q) || code.contains(q) || phone.contains(q);
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: context.pBg,
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          final created = await Navigator.push<bool>(context,
              MaterialPageRoute(builder: (_) => const AdminInviteScreen()));
          if (created == true) _load();
        },
        backgroundColor: kIndigo,
        foregroundColor: Colors.white,
        icon: const Icon(Icons.person_add, size: 18),
        label: const Text('Invite'),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 80), children: [
          Text('Employees (${_filtered.length})',
              style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 12),
          TextField(
            onChanged: (v) => setState(() => _search = v),
            decoration: const InputDecoration(
              hintText: 'Search by name, code, or phone',
              prefixIcon: Icon(Icons.search, size: 20),
            ),
          ),
          const SizedBox(height: 12),
          if (_loading)
            const Padding(
                padding: EdgeInsets.all(40),
                child: Center(child: CircularProgressIndicator())),
          if (!_loading)
            for (final e in _filtered) _employeeCard(e),
        ]),
      ),
    );
  }

  Widget _employeeCard(Map<String, dynamic> e) {
    final user = e['user'] as Map<String, dynamic>?;
    final name = user?['name']?.toString() ?? '—';
    final code = e['employee_code']?.toString() ?? '';
    final shift = e['shift']?.toString() ?? '';
    final email = user?['email']?.toString();
    final phone = user?['phone']?.toString();
    final initials = name.isNotEmpty ? name.trim()[0].toUpperCase() : '?';

    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      decoration: BoxDecoration(
        color: context.pCard,
        border: Border.all(color: context.pBorderSoft),
        borderRadius: BorderRadius.circular(12),
      ),
      child: ListTile(
        leading: CircleAvatar(
          radius: 20,
          backgroundColor: kIndigo.withValues(alpha: 0.1),
          child: Text(initials,
              style: const TextStyle(
                  color: kIndigo, fontWeight: FontWeight.w600)),
        ),
        title: Text(name,
            style: TextStyle(
                color: context.pText, fontWeight: FontWeight.w500, fontSize: 14)),
        subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('$code · ${shift.isEmpty ? "—" : shift}',
              style: TextStyle(color: context.pMuted, fontSize: 11)),
          if (email != null && email.isNotEmpty)
            Text(email,
                style: TextStyle(color: context.pSubText, fontSize: 11),
                overflow: TextOverflow.ellipsis)
          else if (phone != null && phone.isNotEmpty)
            Text(phone,
                style: TextStyle(color: context.pSubText, fontSize: 11)),
        ]),
        trailing: Icon(Icons.chevron_right, color: context.pMuted),
        onTap: () {
          Navigator.push(context,
              MaterialPageRoute(
                  builder: (_) => AdminEmployeeDetailScreen(
                      employeeId: e['id'] as int, name: name)));
        },
      ),
    );
  }
}
