import 'dart:async';

import '../../../core/di/dependency_injection.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/api_result.dart';
import '../../../core/printing/escpos.dart';
import '../../../core/printing/ticket_printer.dart';
import '../../../core/printing/ticket_raster.dart';
import 'printer_store.dart';
import 'ticket_company.dart';
import 'ticket_document.dart';

/// No printer chosen yet on this phone.
class NoPrinterChosen implements Exception {
  const NoPrinterChosen();
}

/// Prints the documents the API already saved. It only reads them: whatever
/// happens to the printer, the sale or the versement stays as it is.
class TicketPrintService {
  TicketPrintService(
    this.printer,
    this._api, {
    this.store = const PrinterStore(),
    this.raster = const TicketRaster(),
  });

  final TicketPrinter printer;
  final ApiClient _api;
  final PrinterStore store;
  final TicketRaster raster;

  /// Whether this phone can print tickets (Android). The screens hide
  /// everything about tickets when it cannot.
  static bool get available =>
      getIt.isRegistered<TicketPrintService>() &&
      getIt<TicketPrintService>().printer.supported;

  /// Prints [document], as DUPLICATA when this phone printed it before.
  /// Throws [NoPrinterChosen] or [PrinterException].
  Future<void> print(
    TicketDocument document, {
    required String tenantId,
    required String tenantName,
  }) async {
    final target = await store.printer();
    if (target == null) throw const NoPrinterChosen();
    final bands = await render(
      document,
      tenantId: tenantId,
      tenantName: tenantName,
    );
    try {
      await printer.print(
        target.address,
        EscPos.job(bands),
        dots: bands.fold(0, (sum, b) => sum + b.height),
      );
    } on PrinterException catch (e) {
      // Part of the ticket, or all of it, may be in the client's hands.
      if (e.problem.mayHavePrinted) await store.markPrinted(document.key);
      rethrow;
    }
    await store.markPrinted(document.key);
  }

  Future<List<TicketBand>> render(
    TicketDocument document, {
    required String tenantId,
    required String tenantName,
  }) async => raster.render(
    document.build(
      await company(tenantId, tenantName),
      duplicate: await store.wasPrinted(document.key),
    ),
  );

  /// The header kept on the phone, refreshed in the background, so a ticket
  /// comes out without a connection. The first time it waits for the API; with
  /// no answer the ticket carries the company's name only.
  Future<TicketCompany> company(String tenantId, String tenantName) async {
    final saved = await store.company(tenantId);
    if (saved != null) {
      unawaited(_fetchCompany(tenantId));
      return saved;
    }
    return await _fetchCompany(tenantId) ?? TicketCompany(name: tenantName);
  }

  Future<TicketCompany?> _fetchCompany(String tenantId) async {
    final result = await _api.get(
      '/tenant/settings',
      decode: (json) => TicketCompany.fromJson(json! as Map<String, dynamic>),
    );
    switch (result) {
      case Success(:final data):
        await store.saveCompany(tenantId, data);
        return data;
      case Failure():
        return null;
    }
  }
}
