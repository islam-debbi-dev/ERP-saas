import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// Phase 40g QA (task 06q): what the key parity test does not check. Same
/// placeholders in the three languages, no empty string, no dash the owner
/// banned, the Arabic of the new blocks really in Arabic, every error code
/// the app maps has its three strings.
Map<String, String> _flat(Object? v, [String prefix = '']) {
  final out = <String, String>{};
  if (v is Map<String, dynamic>) {
    for (final e in v.entries) {
      out.addAll(_flat(e.value, prefix.isEmpty ? e.key : '$prefix.${e.key}'));
    }
  } else if (v is String) {
    out[prefix] = v;
  }
  return out;
}

Map<String, String> _load(String locale) => _flat(
  jsonDecode(File('lib/core/localization/$locale.json').readAsStringSync()),
);

Set<String> _args(String s) =>
    RegExp(r'\{(\w+)\}').allMatches(s).map((m) => m.group(1)!).toSet();

/// The blocks phase 40g added or grew.
const _newBlocks = ['lead.', 'action.', 'home.', 'kpi.', 'delivery.group_'];

void main() {
  final ar = _load('ar');
  final fr = _load('fr');
  final en = _load('en');

  test('every string has the same {placeholders} in ar, fr and en', () {
    final bad = <String>[];
    for (final k in fr.keys) {
      final want = _args(fr[k]!);
      if (_args(ar[k] ?? '').difference(want).isNotEmpty ||
          want.difference(_args(ar[k] ?? '')).isNotEmpty ||
          _args(en[k] ?? '').difference(want).isNotEmpty ||
          want.difference(_args(en[k] ?? '')).isNotEmpty) {
        bad.add('$k: fr ${fr[k]} | ar ${ar[k]} | en ${en[k]}');
      }
    }
    expect(bad, isEmpty, reason: bad.join('\n'));
  });

  test('no empty string', () {
    final bad = [
      for (final m in {'ar': ar, 'fr': fr, 'en': en}.entries)
        for (final e in m.value.entries)
          if (e.value.trim().isEmpty) '${m.key} ${e.key}',
    ];
    expect(bad, isEmpty, reason: bad.join('\n'));
  });

  test('no em or en dash in the phase 40g strings', () {
    final bad = [
      for (final m in {'ar': ar, 'fr': fr, 'en': en}.entries)
        for (final e in m.value.entries)
          if (_newBlocks.any(e.key.startsWith) &&
              (e.value.contains('\u2014') || e.value.contains('\u2013')))
            '${m.key} ${e.key}: ${e.value}',
    ];
    expect(bad, isEmpty, reason: bad.join('\n'));
  });

  test('the Arabic of the phase 40g strings is Arabic, not a copy', () {
    final arabic = RegExp(r'[؀-ۿ]');
    final bad = <String>[];
    for (final e in ar.entries) {
      if (!_newBlocks.any(e.key.startsWith)) continue;
      // A string made only of placeholders, figures or units (DA, BL: the
      // business codes the web also keeps in Arabic) has no word.
      final words = e.value
          .replaceAll(RegExp(r'\{\w+\}'), '')
          .replaceAll(RegExp(r'\b(DA|BL)\b'), '')
          .replaceAll(RegExp(r'[\d\s%·/:()+.,\-DA]'), '');
      if (words.isEmpty) continue;
      if (!arabic.hasMatch(e.value)) bad.add('${e.key}: ${e.value}');
    }
    expect(bad, isEmpty, reason: bad.join('\n'));
  });

  test('every error code mapped by the app has its three strings', () {
    final src = File('lib/core/network/error_messages.dart').readAsStringSync();
    final codes = RegExp(
      r"'([A-Z][A-Z_]+)'",
    ).allMatches(src).map((m) => m.group(1)!).toSet();
    expect(codes, contains('TARGETS_CHANGED'));
    final missing = [
      for (final c in codes)
        for (final m in {'ar': ar, 'fr': fr, 'en': en}.entries)
          if (!m.value.containsKey('errors.$c')) '${m.key} errors.$c',
    ];
    expect(missing, isEmpty, reason: missing.join('\n'));
  });
}
