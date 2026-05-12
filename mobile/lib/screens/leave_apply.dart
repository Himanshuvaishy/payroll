import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../api.dart';
import '../theme.dart';

class LeaveApplyScreen extends StatefulWidget {
  const LeaveApplyScreen({super.key});
  @override
  State<LeaveApplyScreen> createState() => _LeaveApplyScreenState();
}

class _LeaveApplyScreenState extends State<LeaveApplyScreen> {
  List<dynamic> _types = const [];
  int? _typeId;
  DateTime? _start;
  DateTime? _end;
  final _reason = TextEditingController();
  bool _busy = false;
  String? _err;

  @override
  void initState() {
    super.initState();
    _loadTypes();
  }

  Future<void> _loadTypes() async {
    try {
      final r = await Api.instance.get('/leave/types');
      setState(() {
        _types = (r as Map<String, dynamic>)['data'] as List;
        if (_types.isNotEmpty) _typeId = (_types.first as Map)['id'] as int;
      });
    } catch (_) {}
  }

  Future<void> _pick(bool start) async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: start ? (_start ?? now) : (_end ?? _start ?? now),
      firstDate: DateTime(now.year - 1),
      lastDate: DateTime(now.year + 2),
    );
    if (picked != null) {
      setState(() {
        if (start) {
          _start = picked;
          if (_end == null || _end!.isBefore(picked)) _end = picked;
        } else {
          _end = picked;
        }
      });
    }
  }

  Future<void> _submit() async {
    if (_typeId == null || _start == null || _end == null) {
      setState(() => _err = 'Pick leave type and dates.');
      return;
    }
    setState(() {
      _busy = true;
      _err = null;
    });
    try {
      final fmt = DateFormat('yyyy-MM-dd');
      await Api.instance.post('/leave/requests', body: {
        'leave_type_id': _typeId,
        'start_date': fmt.format(_start!),
        'end_date': fmt.format(_end!),
        'reason': _reason.text.trim(),
      });
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (e) {
      setState(() => _err = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Apply for leave')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        const Text('Leave type',
            style: TextStyle(color: kSubText, fontSize: 12)),
        const SizedBox(height: 6),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          decoration: BoxDecoration(
            color: kBg,
            border: Border.all(color: kBorder),
            borderRadius: BorderRadius.circular(10),
          ),
          child: DropdownButton<int>(
            value: _typeId,
            isExpanded: true,
            underline: const SizedBox(),
            dropdownColor: kBg,
            items: _types
                .map((t) => DropdownMenuItem<int>(
                      value: (t as Map)['id'] as int,
                      child: Text(t['name'].toString(),
                          style: const TextStyle(color: kText)),
                    ))
                .toList(),
            onChanged: (v) => setState(() => _typeId = v),
          ),
        ),
        const SizedBox(height: 16),
        Row(children: [
          Expanded(child: _dateField('Start', _start, () => _pick(true))),
          const SizedBox(width: 10),
          Expanded(child: _dateField('End', _end, () => _pick(false))),
        ]),
        const SizedBox(height: 16),
        const Text('Reason',
            style: TextStyle(color: kSubText, fontSize: 12)),
        const SizedBox(height: 6),
        TextField(
          controller: _reason,
          maxLines: 3,
          decoration:
              const InputDecoration(hintText: 'e.g. Family wedding, sick'),
        ),
        const SizedBox(height: 16),
        if (_err != null)
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: kRose.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Text(_err!, style: const TextStyle(color: kRose, fontSize: 12)),
          ),
        const SizedBox(height: 12),
        ElevatedButton(
          onPressed: _busy ? null : _submit,
          child: Text(_busy ? 'Submitting…' : 'Submit leave request'),
        ),
      ]),
    );
  }

  Widget _dateField(String label, DateTime? value, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      child: InputDecorator(
        decoration: InputDecoration(labelText: label),
        child: Text(
          value == null ? 'Pick date' : DateFormat('d MMM yyyy').format(value),
          style: TextStyle(color: value == null ? kSubText : kText),
        ),
      ),
    );
  }
}
