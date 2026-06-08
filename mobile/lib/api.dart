import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';
import 'package:shared_preferences/shared_preferences.dart';

const String apiBase = 'https://payroll.amigo.gg/api/v1';
const String _kToken = 'payroll_token';
const String _kCompany = 'payroll_company_slug';

class ApiException implements Exception {
  ApiException(this.message, {this.status, this.code, this.body});
  final String message;
  final int? status;
  final String? code;
  // Full parsed JSON body when the backend responded with structured
  // data. Callers that need fields beyond `error` + `message` (e.g.
  // `hours_worked` + `required_hours` on the early-checkout gate)
  // read them from here instead of regex-matching the message.
  final Map<String, dynamic>? body;
  @override
  String toString() => message;
}

class Api {
  Api._();
  static final Api instance = Api._();

  /// Wired in `main()` after Auth.bootstrap. Fires whenever any
  /// auth-required request returns 401 — the backend has either
  /// expired the token or deactivated the user. The hook clears the
  /// in-memory `Me`, stashes an optional sign-out reason for the
  /// login screen, and forces the router back to /login.
  /// Added 2026-06-04 alongside the ex-employee block so a status
  /// flip in the admin UI evicts the live session within one tap.
  static Future<void> Function(String? reason)? onUnauthorized;

  Future<String?> token() async {
    final p = await SharedPreferences.getInstance();
    return p.getString(_kToken);
  }

  Future<void> setToken(String? t) async {
    final p = await SharedPreferences.getInstance();
    if (t == null) {
      await p.remove(_kToken);
      await p.remove(_kCompany);
    } else {
      await p.setString(_kToken, t);
    }
  }

  Future<String?> companySlug() async {
    final p = await SharedPreferences.getInstance();
    return p.getString(_kCompany);
  }

  Future<void> setCompanySlug(String slug) async {
    final p = await SharedPreferences.getInstance();
    await p.setString(_kCompany, slug);
  }

  Future<Map<String, String>> _headers({bool auth = true, bool json = true}) async {
    final h = <String, String>{};
    if (json) h['Content-Type'] = 'application/json';
    if (auth) {
      final t = await token();
      if (t != null) h['Authorization'] = 'Bearer $t';
      final s = await companySlug();
      if (s != null) h['X-Company-Slug'] = s;
    }
    return h;
  }

  Future<dynamic> get(String path, {bool auth = true}) async {
    final r = await http.get(
      Uri.parse('$apiBase$path'),
      headers: await _headers(auth: auth, json: false),
    );
    return _parse(r);
  }

  Future<dynamic> post(String path, {Object? body, bool auth = true}) async {
    final r = await http.post(
      Uri.parse('$apiBase$path'),
      headers: await _headers(auth: auth),
      body: jsonEncode(body ?? {}),
    );
    return _parse(r);
  }

  Future<dynamic> patch(String path, {Object? body, bool auth = true}) async {
    final r = await http.patch(
      Uri.parse('$apiBase$path'),
      headers: await _headers(auth: auth),
      body: jsonEncode(body ?? {}),
    );
    return _parse(r);
  }

  Future<dynamic> delete(String path, {bool auth = true}) async {
    final r = await http.delete(
      Uri.parse('$apiBase$path'),
      headers: await _headers(auth: auth, json: false),
    );
    return _parse(r);
  }

  Future<dynamic> upload(
    String path, {
    required File file,
    required String fileField,
    Map<String, String> fields = const {},
  }) async {
    final req = http.MultipartRequest('POST', Uri.parse('$apiBase$path'));
    req.headers.addAll(await _headers(auth: true, json: false));
    req.fields.addAll(fields);
    req.files.add(
      await http.MultipartFile.fromPath(
        fileField,
        file.path,
        contentType: MediaType('image', 'jpeg'),
      ),
    );
    final streamed = await req.send();
    final r = await http.Response.fromStream(streamed);
    return _parse(r);
  }

  /// Multipart POST that supports multiple files under a single field
  /// (e.g. `attachments[]`) with auto-detected MIME types based on the
  /// file extension. Used by the reimbursements flow where an employee
  /// attaches one or more receipts to a claim.
  Future<dynamic> uploadMany(
    String path, {
    required List<File> files,
    required String fileField,
    Map<String, String> fields = const {},
  }) async {
    final req = http.MultipartRequest('POST', Uri.parse('$apiBase$path'));
    req.headers.addAll(await _headers(auth: true, json: false));
    req.fields.addAll(fields);
    for (final f in files) {
      req.files.add(
        await http.MultipartFile.fromPath(
          fileField,
          f.path,
          contentType: _mimeFor(f.path),
        ),
      );
    }
    final streamed = await req.send();
    final r = await http.Response.fromStream(streamed);
    return _parse(r);
  }

  MediaType _mimeFor(String path) {
    final ext = path.split('.').last.toLowerCase();
    switch (ext) {
      case 'jpg':
      case 'jpeg':
        return MediaType('image', 'jpeg');
      case 'png':
        return MediaType('image', 'png');
      case 'webp':
        return MediaType('image', 'webp');
      case 'pdf':
        return MediaType('application', 'pdf');
      default:
        return MediaType('application', 'octet-stream');
    }
  }

  dynamic _parse(http.Response r) {
    if (r.statusCode == 204) return null;
    dynamic body;
    try {
      body = r.body.isEmpty ? null : jsonDecode(r.body);
    } catch (_) {
      body = r.body;
    }

    if (r.statusCode >= 200 && r.statusCode < 300) return body;

    // Default message is user-friendly (no raw HTTP code) — Play Store
    // review on 2026-05-28 flagged screens that surfaced "Request failed
    // (504)" / "[504]" as "incorrect placeholder content". The status
    // code is still on ApiException.status for callers that need to
    // differentiate (auth/forbidden/etc.); only the user-facing default
    // changed. Backend-provided body['message']/body['error'] still wins
    // when present so specific errors aren't lost.
    String msg = "Couldn't load. Please check your connection and try again.";
    String? code;
    if (body is Map<String, dynamic>) {
      msg = (body['message'] as String?) ?? (body['error'] as String?) ?? msg;
      code = body['error'] as String?;
    }

    // 401 = either the token is stale OR the user was deactivated since
    // the last request. Either way we want the live session evicted —
    // fire the global hook (registered in main.dart). We pass a reason
    // ONLY when the backend tagged this as account_disabled so the login
    // screen can explain what happened; a plain stale token gets a
    // quiet redirect instead. Fire-and-forget — the request still
    // throws below so the caller's try/catch fires normally.
    if (r.statusCode == 401) {
      final reason = code == 'account_disabled' ? msg : null;
      final cb = Api.onUnauthorized;
      if (cb != null) {
        // ignore: discarded_futures
        cb(reason);
      }
    }

    // Preserve the parsed body when it's a JSON object so callers can
    // read structured fields (e.g. early_checkout: hours_worked,
    // required_hours). Non-JSON / list responses skip — callers can
    // still rely on code + message for those.
    final bodyMap = body is Map<String, dynamic> ? body : null;
    throw ApiException(msg, status: r.statusCode, code: code, body: bodyMap);
  }
}
