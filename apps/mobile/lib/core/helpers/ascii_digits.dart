import 'package:flutter/services.dart';

/// [text] with the Arabic Indic digits (U+0660 to U+0669) and the Eastern
/// Arabic ones (U+06F0 to U+06F9) written as 0 to 9; nothing else changes.
String asciiDigits(String text) {
  final out = StringBuffer();
  for (final c in text.codeUnits) {
    if (c >= 0x0660 && c <= 0x0669) {
      out.writeCharCode(0x30 + c - 0x0660);
    } else if (c >= 0x06F0 && c <= 0x06F9) {
      out.writeCharCode(0x30 + c - 0x06F0);
    } else {
      out.writeCharCode(c);
    }
  }
  return out.toString();
}

/// Some Arabic keyboards type Arabic Indic digits: a number field that
/// filters to 0-9 would take nothing, silently. Put it before the filter.
/// One code unit for one code unit, so the cursor stays where it was.
class AsciiDigitsFormatter extends TextInputFormatter {
  const AsciiDigitsFormatter();

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    final text = asciiDigits(newValue.text);
    return text == newValue.text ? newValue : newValue.copyWith(text: text);
  }
}
