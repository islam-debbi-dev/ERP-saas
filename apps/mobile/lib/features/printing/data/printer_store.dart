import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../../../core/printing/ticket_printer.dart';
import 'ticket_company.dart';

/// What printing remembers on this phone: the printer, the company's header
/// (to print without a connection) and the documents already printed.
class PrinterStore {
  const PrinterStore();

  static const _printerKey = 'printer.chosen';
  static const _printedKey = 'printer.printed';

  /// A phone prints far fewer documents than this in a month.
  static const maxPrinted = 1000;

  static String _companyKey(String tenantId) => 'printer.company.$tenantId';

  Future<PairedPrinter?> printer() async {
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getStringList(_printerKey);
    return saved == null || saved.length != 2
        ? null
        : PairedPrinter(address: saved[0], name: saved[1]);
  }

  Future<void> savePrinter(PairedPrinter printer) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setStringList(_printerKey, [printer.address, printer.name]);
  }

  Future<TicketCompany?> company(String tenantId) async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_companyKey(tenantId));
    return raw == null
        ? null
        : TicketCompany.fromJson(jsonDecode(raw) as Map<String, dynamic>);
  }

  Future<void> saveCompany(String tenantId, TicketCompany company) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_companyKey(tenantId), jsonEncode(company.toJson()));
  }

  Future<bool> wasPrinted(String key) async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getStringList(_printedKey)?.contains(key) ?? false;
  }

  Future<void> markPrinted(String key) async {
    final prefs = await SharedPreferences.getInstance();
    final keys = prefs.getStringList(_printedKey) ?? <String>[];
    if (keys.contains(key)) return;
    keys.add(key);
    if (keys.length > maxPrinted) keys.removeRange(0, keys.length - maxPrinted);
    await prefs.setStringList(_printedKey, keys);
  }
}
