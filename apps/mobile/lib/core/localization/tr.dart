import 'package:flutter/widgets.dart';

import 'app_localizations.dart';

extension TranslateContext on BuildContext {
  /// Looks [key] up in the active locale file (nested keys use dots, e.g.
  /// `jb.cart.title`). Falls back to the key itself so a missing string is
  /// visible instead of blank.
  String tr(String key, {Map<String, Object>? args}) {
    var value = AppLocalizations.of(this)?.translate(key) ?? key;
    args?.forEach((name, arg) => value = value.replaceAll('{$name}', '$arg'));
    return value;
  }

  /// [key] counting [n], passed as `{n}`: `<key>_one`, `_two`, `_few`
  /// (3 to 10) and `_many` (11 to 99) hold the forms Arabic needs; [key]
  /// itself the rest. French and English only differ at one.
  String trCount(String key, int n) {
    final rest = n % 100;
    final form = n == 1
        ? '_one'
        : n == 2
        ? '_two'
        : rest >= 3 && rest <= 10
        ? '_few'
        : rest >= 11
        ? '_many'
        : '';
    return tr('$key$form', args: {'n': n});
  }
}
