import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/helpers/ascii_digits.dart';

/// Phase 40g task 07 (06q F6): a keyboard that types Arabic Indic digits
/// still fills a number field.
void main() {
  TextEditingValue run(String text) =>
      const AsciiDigitsFormatter().formatEditUpdate(
        TextEditingValue.empty,
        TextEditingValue(
          text: text,
          selection: TextSelection.collapsed(offset: text.length),
        ),
      );

  test('Arabic Indic and Eastern Arabic digits become 0 to 9', () {
    expect(asciiDigits('٠١٢٣٤٥٦٧٨٩'), '0123456789');
    expect(asciiDigits('۰۱۲۳۴۵۶۷۸۹'), '0123456789');
  });

  test('other characters and the cursor stay where they were', () {
    final v = run('1٢,۵ x');
    expect(v.text, '12,5 x');
    expect(v.selection, const TextSelection.collapsed(offset: 6));
  });
}
