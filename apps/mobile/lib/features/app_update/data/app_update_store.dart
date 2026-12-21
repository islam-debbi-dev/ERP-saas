import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import 'app_update_info.dart';

/// What the update check remembers between launches.
class AppUpdateStore {
  static const _attemptKey = 'app_update.attempted_at';
  static const _answerKey = 'app_update.answer';
  static const _dismissedKey = 'app_update.dismissed';

  Future<DateTime?> lastAttempt() async {
    final prefs = await SharedPreferences.getInstance();
    final millis = prefs.getInt(_attemptKey);
    return millis == null ? null : DateTime.fromMillisecondsSinceEpoch(millis);
  }

  Future<void> saveAttempt(DateTime at) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setInt(_attemptKey, at.millisecondsSinceEpoch);
  }

  /// The last successful answer, null when the last call failed.
  Future<AppUpdateInfo?> answer() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_answerKey);
    if (raw == null) return null;
    return AppUpdateInfo.fromJson(jsonDecode(raw) as Map<String, dynamic>);
  }

  Future<void> saveAnswer(AppUpdateInfo? info) async {
    final prefs = await SharedPreferences.getInstance();
    if (info == null) {
      await prefs.remove(_answerKey);
    } else {
      await prefs.setString(_answerKey, jsonEncode(info.toJson()));
    }
  }

  /// The version the user answered "later" to.
  Future<String?> dismissedVersion() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_dismissedKey);
  }

  Future<void> saveDismissedVersion(String version) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_dismissedKey, version);
  }
}
