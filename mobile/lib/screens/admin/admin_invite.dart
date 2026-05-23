import 'package:flutter/material.dart';

import '../../api.dart';
import '../../helpers.dart';
import '../../theme.dart';

class AdminInviteScreen extends StatefulWidget {
  const AdminInviteScreen({super.key});
  @override
  State<AdminInviteScreen> createState() => _AdminInviteScreenState();
}

class _AdminInviteScreenState extends State<AdminInviteScreen> {
  int _step = 0;
  bool _busy = false;
  String? _err;

  String _phone = '';
  String _name = '';
  String _role = 'employee';
  String _shift = 'morning';
  int? _departmentId; // null = no team
  String _empCode = '';
  String _doj = DateTime.now().toIso8601String().substring(0, 10);
  String _email = '';

  List<Map<String, dynamic>> _teams = const [];
  // Inline-create-team state (matches the web wizard's UX).
  bool _creatingTeam = false;
  String _newTeamName = '';
  bool _creatingTeamBusy = false;
  String? _createErr;

  static const _stepLabels = [
    'Contact',
    'Name',
    'Role',
    'Code',
    'Joining',
    'Review',
  ];

  @override
  void initState() {
    super.initState();
    _loadTeams();
  }

  Future<void> _loadTeams() async {
    try {
      final r = await Api.instance.get('/departments');
      setState(() {
        _teams = ((r as Map<String, dynamic>)['data'] as List)
            .cast<Map<String, dynamic>>();
      });
    } catch (_) {
      // Non-critical: dropdown just stays empty; admin can skip team.
    }
  }

  Future<void> _createTeamInline() async {
    final name = _newTeamName.trim();
    if (name.isEmpty) {
      setState(() => _createErr = 'Team name is required.');
      return;
    }
    setState(() {
      _creatingTeamBusy = true;
      _createErr = null;
    });
    try {
      final r = await Api.instance
          .post('/departments', body: {'name': name});
      final id = ((r as Map<String, dynamic>)['data'] as Map)['id'] as int;
      await _loadTeams();
      setState(() {
        _departmentId = id;
        _newTeamName = '';
        _creatingTeam = false;
      });
    } on ApiException catch (e) {
      setState(() => _createErr = e.message);
    } finally {
      if (mounted) setState(() => _creatingTeamBusy = false);
    }
  }

  bool _isValidEmail(String s) {
    if (s.isEmpty) return false;
    return RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(s.trim());
  }

  void _next() {
    setState(() => _err = null);
    if (_step == 0) {
      final rawPhone = _phone.trim();
      final rawEmail = _email.trim();

      if (rawPhone.isEmpty && rawEmail.isEmpty) {
        setState(() => _err =
            'Enter at least a phone OR an email — we send the invite link via SMS or email.');
        return;
      }

      if (rawPhone.isNotEmpty) {
        final normalized = normalizeIndianPhone(rawPhone);
        if (!RegExp(r'^\+\d{10,15}$').hasMatch(normalized)) {
          setState(() => _err =
              'Phone looks invalid. Use 10 digits for Indian numbers (we add +91) or full international format.');
          return;
        }
        _phone = normalized;
      }

      if (rawEmail.isNotEmpty && !_isValidEmail(rawEmail)) {
        setState(() => _err =
            'Email looks invalid. Use something like name@company.com.');
        return;
      }
      _email = rawEmail.toLowerCase();
    }
    if (_step == 1 && _name.trim().length < 2) {
      setState(() => _err = "Please enter the employee's full name.");
      return;
    }
    setState(() => _step = (_step + 1).clamp(0, _stepLabels.length - 1));
  }

  void _back() => setState(() {
        _err = null;
        _step = (_step - 1).clamp(0, _stepLabels.length - 1);
      });

  Future<void> _send() async {
    setState(() {
      _busy = true;
      _err = null;
    });
    try {
      await Api.instance.post('/invitations', body: {
        'phone': _phone.trim().isEmpty ? null : _phone.trim(),
        'email': _email.trim().isEmpty ? null : _email.trim(),
        'name': _name.trim(),
        'role': _role,
        'shift': _shift,
        'department_id': _departmentId,
        'employee_code': _empCode.trim().isEmpty ? null : _empCode.trim(),
        'date_of_joining': _doj,
      });
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: DateTime.parse(_doj),
      firstDate: DateTime(2024),
      lastDate: DateTime.now().add(const Duration(days: 365)),
    );
    if (picked != null) {
      setState(() => _doj = picked.toIso8601String().substring(0, 10));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: context.pBg,
      appBar: AppBar(
        title: const Text('Invite an employee'),
        actions: [
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 16),
            child: Text('Step ${_step + 1} of ${_stepLabels.length}',
                style: TextStyle(color: context.pMuted, fontSize: 12)),
          ),
        ],
      ),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        // Progress bar
        Row(
          children: List.generate(_stepLabels.length, (i) {
            final state = i < _step
                ? kIndigo
                : i == _step
                    ? kIndigoSoft
                    : context.pBorderSoft;
            return Expanded(
              child: Padding(
                padding: EdgeInsets.only(right: i == _stepLabels.length - 1 ? 0 : 4),
                child: Column(children: [
                  Container(
                    height: 5,
                    decoration: BoxDecoration(
                        color: state, borderRadius: BorderRadius.circular(99)),
                  ),
                  const SizedBox(height: 4),
                  Text(_stepLabels[i],
                      style: TextStyle(
                          color: i == _step ? kIndigo : context.pMuted,
                          fontSize: 9,
                          fontWeight: i == _step
                              ? FontWeight.w600
                              : FontWeight.normal)),
                ]),
              ),
            );
          }),
        ),
        const SizedBox(height: 16),

        if (_step > 0) _summaryChips(),

        const SizedBox(height: 12),

        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: context.pCard,
            border: Border.all(color: context.pBorderSoft),
            borderRadius: BorderRadius.circular(14),
          ),
          child: _stepBody(),
        ),

        if (_err != null) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
                color: kRose.withValues(alpha: 0.1),
                border: Border.all(color: kRose.withValues(alpha: 0.4)),
                borderRadius: BorderRadius.circular(10)),
            child: Text(_err!,
                style: const TextStyle(color: kRoseDark, fontSize: 12)),
          ),
        ],

        const SizedBox(height: 16),
        Row(children: [
          if (_step > 0)
            Expanded(
              child: OutlinedButton(
                  onPressed: _back, child: const Text('← Back')),
            ),
          if (_step > 0) const SizedBox(width: 10),
          Expanded(
            child: ElevatedButton(
              onPressed: _busy
                  ? null
                  : (_step < _stepLabels.length - 1 ? _next : _send),
              style: _step == _stepLabels.length - 1
                  ? ElevatedButton.styleFrom(backgroundColor: kEmerald)
                  : null,
              child: Text(_busy
                  ? 'Sending…'
                  : _step < _stepLabels.length - 1
                      ? 'Next →'
                      : '✓ Send invitation'),
            ),
          ),
        ]),
      ]),
    );
  }

  Widget _summaryChips() {
    final chips = <String>[];
    if (_step > 0 && _phone.isNotEmpty) chips.add('📱 $_phone');
    if (_step > 0 && _email.isNotEmpty) chips.add('✉️ $_email');
    if (_step > 1) chips.add('👤 $_name');
    if (_step > 2) chips.add('$_role · $_shift');
    if (_step > 3) chips.add('#${_empCode.isEmpty ? "auto" : _empCode}');
    if (_step > 4) chips.add('📅 $_doj');
    return Wrap(
      spacing: 6,
      runSpacing: 6,
      children: chips
          .map((c) => Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: context.pCard,
                  border: Border.all(color: context.pBorderSoft),
                  borderRadius: BorderRadius.circular(99),
                ),
                child: Text(c,
                    style: TextStyle(color: context.pSubText, fontSize: 11)),
              ))
          .toList(),
    );
  }

  Widget _stepBody() {
    switch (_step) {
      case 0:
        return _stepBlock(
          title: 'How should we reach them?',
          desc:
              'Enter a phone number, an email, or both. The invite link will be sent via SMS, email, or both — at least one is required.',
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Padding(
              padding: EdgeInsets.only(bottom: 4),
              child: Text('Phone',
                  style: TextStyle(
                      color: context.pSubText,
                      fontSize: 11,
                      fontWeight: FontWeight.w500)),
            ),
            TextFormField(
              autofocus: true,
              keyboardType: TextInputType.phone,
              initialValue: _phone,
              onChanged: (v) => _phone = v,
              decoration: const InputDecoration(
                hintText: '98XXXXXXXX  or  +91 98XXXXXXXX',
              ),
            ),
            Padding(
              padding: EdgeInsets.only(top: 4),
              child: Text('Indian 10-digit numbers auto-prefix with +91.',
                  style: TextStyle(color: context.pMuted, fontSize: 10)),
            ),
            const SizedBox(height: 14),
            Row(children: [
              Expanded(child: Container(height: 1, color: context.pBorderSoft)),
              Padding(
                padding: EdgeInsets.symmetric(horizontal: 10),
                child: Text('AND / OR',
                    style: TextStyle(
                        color: context.pMuted, fontSize: 9, letterSpacing: 1.2)),
              ),
              Expanded(child: Container(height: 1, color: context.pBorderSoft)),
            ]),
            const SizedBox(height: 14),
            Padding(
              padding: EdgeInsets.only(bottom: 4),
              child: Text('Email',
                  style: TextStyle(
                      color: context.pSubText,
                      fontSize: 11,
                      fontWeight: FontWeight.w500)),
            ),
            TextFormField(
              keyboardType: TextInputType.emailAddress,
              initialValue: _email,
              onChanged: (v) => _email = v,
              decoration: const InputDecoration(
                hintText: 'name@company.com',
              ),
            ),
            Padding(
              padding: EdgeInsets.only(top: 4),
              child: Text(
                  'Useful for payslip delivery and password recovery later.',
                  style: TextStyle(color: context.pMuted, fontSize: 10)),
            ),
          ]),
        );
      case 1:
        return _stepBlock(
          title: "What's their full name?",
          desc: 'Used in the SMS, on their profile, and on payslips.',
          child: TextField(
            autofocus: true,
            onChanged: (v) => _name = v,
            decoration: const InputDecoration(hintText: 'e.g. Priya Sharma'),
          ),
        );
      case 2:
        return _stepBlock(
          title: 'Role, team and shift',
          desc: 'You can change all of this later.',
          child: Column(children: [
            DropdownButtonFormField<String>(
              value: _role,
              decoration: const InputDecoration(labelText: 'Role'),
              items: const [
                DropdownMenuItem(value: 'employee', child: Text('Employee')),
                DropdownMenuItem(value: 'manager', child: Text('Manager')),
                DropdownMenuItem(value: 'hr', child: Text('HR')),
                DropdownMenuItem(value: 'admin', child: Text('Admin')),
              ],
              onChanged: (v) => setState(() => _role = v ?? 'employee'),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              value: _shift,
              decoration: const InputDecoration(labelText: 'Shift'),
              items: const [
                DropdownMenuItem(
                    value: 'morning',
                    child: Text('Morning (7 AM – 4 PM)')),
                DropdownMenuItem(
                    value: 'evening',
                    child: Text('Evening (2 PM – 11 PM)')),
              ],
              onChanged: (v) => setState(() => _shift = v ?? 'morning'),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<int?>(
              value: _departmentId,
              decoration: const InputDecoration(labelText: 'Team (optional)'),
              items: [
                const DropdownMenuItem<int?>(value: null, child: Text('— No team —')),
                ..._teams.map((t) => DropdownMenuItem<int?>(
                      value: t['id'] as int,
                      child: Text('${t['name']}'
                          '${t['active_member_count'] != null ? ' · ${t['active_member_count']} member(s)' : ''}'),
                    )),
              ],
              onChanged: (v) => setState(() => _departmentId = v),
            ),
            const SizedBox(height: 8),
            if (!_creatingTeam)
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  onPressed: () => setState(() {
                    _creatingTeam = true;
                    _createErr = null;
                  }),
                  icon: const Icon(Icons.add, size: 16),
                  label: const Text('Create new team'),
                  style: TextButton.styleFrom(foregroundColor: kIndigo),
                ),
              )
            else
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: kIndigoSoft.withValues(alpha: 0.3),
                  border: Border.all(color: kIndigo.withValues(alpha: 0.4)),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('NEW TEAM',
                      style: TextStyle(
                          color: kIndigo,
                          fontSize: 10,
                          letterSpacing: 1.2,
                          fontWeight: FontWeight.w600)),
                  const SizedBox(height: 8),
                  TextField(
                    autofocus: true,
                    onChanged: (v) => _newTeamName = v,
                    decoration: const InputDecoration(
                      hintText: 'e.g. Front desk',
                      isDense: true,
                    ),
                    onSubmitted: (_) => _createTeamInline(),
                  ),
                  const SizedBox(height: 8),
                  Row(children: [
                    ElevatedButton(
                      onPressed: _creatingTeamBusy ? null : _createTeamInline,
                      child: Text(_creatingTeamBusy ? 'Saving…' : 'Create'),
                    ),
                    const SizedBox(width: 8),
                    TextButton(
                      onPressed: _creatingTeamBusy
                          ? null
                          : () => setState(() {
                                _creatingTeam = false;
                                _newTeamName = '';
                                _createErr = null;
                              }),
                      child: const Text('Cancel'),
                    ),
                  ]),
                  if (_createErr != null) ...[
                    const SizedBox(height: 4),
                    Text(_createErr!, style: const TextStyle(color: kRose, fontSize: 11)),
                  ],
                ]),
              ),
          ]),
        );
      case 3:
        return _stepBlock(
          title: 'Employee code',
          desc:
              'Internal ID for payslips and reports. Leave blank to auto-generate.',
          child: TextField(
            autofocus: true,
            onChanged: (v) => _empCode = v,
            decoration:
                const InputDecoration(hintText: 'Auto-generated if blank'),
          ),
        );
      case 4:
        return _stepBlock(
          title: 'When did they join?',
          desc: 'Their attendance calendar starts from this date.',
          child: InkWell(
            onTap: _pickDate,
            child: InputDecorator(
              decoration: const InputDecoration(labelText: 'Date of joining'),
              child: Text(_doj, style: TextStyle(color: context.pText)),
            ),
          ),
        );
      case 5:
        final hasPhone = _phone.isNotEmpty;
        final hasEmail = _email.isNotEmpty;
        final channel = hasPhone && hasEmail
            ? 'Invite will be sent via both SMS and email.'
            : hasPhone
                ? 'Invite will be sent via SMS.'
                : 'Invite will be sent via email.';

        return _stepBlock(
          title: 'Review and send',
          desc: 'Double-check the details. Invitation link expires in 7 days.',
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                  color: context.pBg, borderRadius: BorderRadius.circular(10)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('SUMMARY',
                    style: TextStyle(
                        color: context.pMuted, fontSize: 9, letterSpacing: 1.2)),
                const SizedBox(height: 8),
                _reviewRow('Name', _name),
                _reviewRow('Phone', hasPhone ? _phone : '—'),
                _reviewRow('Email', hasEmail ? _email : '—'),
                _reviewRow('Role', '$_role · $_shift'),
                _reviewRow('Code', _empCode.isEmpty ? 'auto' : _empCode),
                _reviewRow('Joining', _doj),
              ]),
            ),
            const SizedBox(height: 12),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                  color: kIndigo.withValues(alpha: 0.08),
                  border: Border.all(color: kIndigo.withValues(alpha: 0.3)),
                  borderRadius: BorderRadius.circular(10)),
              child: Text(channel,
                  style: const TextStyle(color: kIndigo, fontSize: 11)),
            ),
          ]),
        );
    }
    return const SizedBox.shrink();
  }

  Widget _stepBlock(
      {required String title, required String desc, required Widget child}) {
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(title,
          style:
              TextStyle(color: context.pText, fontSize: 18, fontWeight: FontWeight.w600)),
      const SizedBox(height: 4),
      Text(desc, style: TextStyle(color: context.pSubText, fontSize: 12)),
      const SizedBox(height: 14),
      child,
    ]);
  }

  Widget _reviewRow(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(children: [
        Text(label, style: TextStyle(color: context.pMuted, fontSize: 12)),
        const Spacer(),
        Flexible(
            child: Text(value,
                textAlign: TextAlign.right,
                style: TextStyle(
                    color: context.pText,
                    fontSize: 12,
                    fontWeight: FontWeight.w500))),
      ]),
    );
  }
}
