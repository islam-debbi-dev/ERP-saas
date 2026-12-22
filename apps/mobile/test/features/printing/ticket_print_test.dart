import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/printing/ticket_printer.dart';
import 'package:orvynt_starter/features/printing/data/printer_store.dart';
import 'package:orvynt_starter/features/printing/data/bl_ticket.dart';
import 'package:orvynt_starter/features/printing/data/ticket_print_service.dart';
import 'package:orvynt_starter/features/printing/ui/printer_screen.dart';
import 'package:orvynt_starter/features/printing/ui/ticket_print_button.dart';
import 'package:orvynt_starter/features/printing/ui/ticket_preview.dart';
import 'package:orvynt_starter/features/sales/data/models/sale.dart';
import 'package:orvynt_starter/features/sales/ui/sale_result_view.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/fake_ticket_printer.dart';
import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';

const settings = {
  'raisonSociale': 'SARL Benali',
  'adresse': 'Sétif',
  'telephone': '036 00 00 00',
  'rc': 'RC-1',
  'nif': 'NIF-1',
  'nis': null,
  'ai': null,
  'tvaMention': 'TVA non applicable',
  'documentFooter': null,
};

const xprinter = PairedPrinter(address: '66:22:11:00:AA:BB', name: 'XP-P801A');

void main() {
  const store = PrinterStore();
  late FakeTicketPrinter printer;
  late FakeAdapter api;
  late bool online;

  TicketPrintService service() => getIt<TicketPrintService>();

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    online = true;
    printer = FakeTicketPrinter();
    api = FakeAdapter(
      (_) => online
          ? const FakeReply(200, settings)
          : const FakeReply.fail(DioExceptionType.connectionError),
    );
    getIt.registerSingleton<TicketPrintService>(
      TicketPrintService(
        printer,
        ApiClient(
          dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
            ..httpClientAdapter = api,
        ),
      ),
    );
  });
  tearDown(getIt.reset);

  final sale = Sale.fromJson(saleResultJson()['sale'] as Map<String, dynamic>);

  group('service', () {
    TestWidgetsFlutterBinding.ensureInitialized();

    Future<void> print() => service().print(
      BlTicket(sale),
      tenantId: 't',
      tenantName: 'Grossiste Demo',
    );

    test('no printer chosen', () async {
      await expectLater(print(), throwsA(isA<NoPrinterChosen>()));
      expect(printer.attempts, 0);
    });

    test('the second ticket is a duplicata', () async {
      await store.savePrinter(xprinter);
      expect(await store.wasPrinted('sale:sale-1'), isFalse);
      await print();
      expect(printer.jobs.single.address, xprinter.address);
      expect(await store.wasPrinted('sale:sale-1'), isTrue);
      await print();
      // The DUPLICATA frame makes it taller.
      expect(printer.jobs[1].dots, greaterThan(printer.jobs[0].dots));
    });

    test('nothing came out: the next ticket is still the original', () async {
      await store.savePrinter(xprinter);
      for (final problem in [
        PrinterProblem.unreachable,
        PrinterProblem.noPaper,
        PrinterProblem.bluetoothOff,
        PrinterProblem.permission,
      ]) {
        printer.failures.add(problem);
        await expectLater(print(), throwsA(isA<PrinterException>()));
        expect(await store.wasPrinted('sale:sale-1'), isFalse);
      }
    });

    test('cut in the middle: the next ticket is a duplicata', () async {
      await store.savePrinter(xprinter);
      printer.failures.add(PrinterProblem.interrupted);
      await expectLater(print(), throwsA(isA<PrinterException>()));
      expect(await store.wasPrinted('sale:sale-1'), isTrue);
    });

    test('the company header is kept for printing offline', () async {
      online = false;
      expect((await service().company('t', 'Demo')).name, 'Demo');
      online = true;
      expect((await service().company('t', 'Demo')).name, 'SARL Benali');
      online = false;
      final offline = await service().company('t', 'Demo');
      expect(offline.name, 'SARL Benali');
      expect(offline.phone, '036 00 00 00');
      // Another company on the same phone never gets this header.
      expect((await service().company('other', 'Autre')).name, 'Autre');
    });

    test('the printed list stays bounded', () async {
      for (var i = 0; i < PrinterStore.maxPrinted + 5; i++) {
        await store.markPrinted('sale:$i');
      }
      expect(await store.wasPrinted('sale:0'), isFalse);
      expect(
        await store.wasPrinted('sale:${PrinterStore.maxPrinted + 4}'),
        isTrue,
      );
    });
  });

  /// Drawing and preferences run on real async I/O, outside the fake clock.
  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 12; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 15)),
      );
      await tester.pump(const Duration(milliseconds: 60));
    }
  }

  /// Opened from another screen, like the app does: the loader of the ticket
  /// example would otherwise keep [pumpScreen] waiting.
  Future<void> openPrinterScreen(
    WidgetTester tester, {
    String locale = 'fr',
    ThemeMode themeMode = ThemeMode.light,
  }) async {
    await pumpScreen(
      tester,
      Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () => Navigator.of(context).push<void>(
              MaterialPageRoute(builder: (_) => const PrinterScreen()),
            ),
            child: const Text('open'),
          ),
        ),
      ),
      locale: locale,
      themeMode: themeMode,
    );
    await tester.tap(find.text('open'));
    await settle(tester);
  }

  final button = find.byType(TicketPrintButton);

  Future<void> openSale(WidgetTester tester, {String locale = 'fr'}) async {
    await pumpScreen(
      tester,
      SaleResultView(
        result: SaleResult.fromJson(saleResultJson()),
        onDone: () {},
      ),
      locale: locale,
    );
    await settle(tester);
  }

  testWidgets('first print: choose the printer, then the ticket comes out', (
    tester,
  ) async {
    await openSale(tester);
    expect(find.text('Imprimer'), findsOneWidget);
    await tester.tap(button);
    await settle(tester);
    expect(find.byType(PrinterScreen), findsOneWidget);
    await tester.tap(find.text('XP-P801A'));
    await settle(tester);
    expect(find.byType(PrinterScreen), findsNothing);
    expect(printer.jobs, hasLength(1));
    expect(find.text('Ticket imprimé'), findsOneWidget);
    expect(find.text('Réimprimer'), findsOneWidget);
    expect((await store.printer())?.address, xprinter.address);
  });

  testWidgets('printer off: says so, then prints on retry', (tester) async {
    await store.savePrinter(xprinter);
    await openSale(tester);
    printer.failures.add(PrinterProblem.unreachable);
    await tester.tap(button);
    await settle(tester);
    expect(find.text('Ticket non imprimé'), findsOneWidget);
    expect(find.text("Changer d'imprimante"), findsOneWidget);
    expect(printer.jobs, isEmpty);
    await tester.tap(find.text('Réessayer'));
    await settle(tester);
    expect(printer.attempts, 2);
    expect(printer.jobs, hasLength(1));
    // Printing only reads the document: the one call is the header.
    expect(api.sent.map((r) => '${r.method} ${r.path}').toSet(), {
      'GET /tenant/settings',
    });
  });

  testWidgets('permission refused: opens the app settings', (tester) async {
    await store.savePrinter(xprinter);
    await openSale(tester);
    printer.failures.add(PrinterProblem.permission);
    await tester.tap(button);
    await settle(tester);
    await tester.tap(find.text("Ouvrir les réglages de l'application"));
    await settle(tester);
    expect(printer.appSettings, 1);
    expect(find.text('Imprimer'), findsOneWidget);
  });

  testWidgets('a facture has no ticket', (tester) async {
    final json = saleResultJson();
    (json['sale'] as Map<String, dynamic>)['type'] = 'FACTURE';
    await pumpScreen(
      tester,
      SaleResultView(result: SaleResult.fromJson(json)),
      locale: 'fr',
    );
    expect(button, findsNothing);
    expect(find.text('Partager PDF'), findsOneWidget);
  });

  testWidgets('no ticket button where the phone cannot print', (tester) async {
    getIt.unregister<TicketPrintService>();
    getIt.registerSingleton(
      TicketPrintService(
        FakeTicketPrinter(supported: false),
        ApiClient(dio: Dio()),
      ),
    );
    await openSale(tester);
    expect(button, findsNothing);
    expect(find.text('Terminé'), findsOneWidget);
  });

  testWidgets('no paired device: opens the Bluetooth settings', (tester) async {
    printer.devices = const [];
    await openPrinterScreen(tester);
    await tester.tap(find.text('Associer une imprimante'));
    await settle(tester);
    expect(printer.bluetoothSettings, 1);
    // Paired meanwhile: back in the app, it is in the list.
    printer.devices = const [xprinter];
    for (final s in [
      AppLifecycleState.inactive,
      AppLifecycleState.hidden,
      AppLifecycleState.paused,
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(s);
    }
    await settle(tester);
    expect(find.text('XP-P801A'), findsOneWidget);
  });

  for (final locale in ['ar', 'fr', 'en']) {
    for (final mode in [ThemeMode.light, ThemeMode.dark]) {
      testWidgets('360 dp, $locale, ${mode.name}', (tester) async {
        await store.savePrinter(xprinter);
        await openPrinterScreen(tester, locale: locale, themeMode: mode);
        expectNoOverflow(tester);
        await tester.scrollUntilVisible(
          find.byType(TicketPreview),
          200,
          scrollable: find.byType(Scrollable).first,
        );
        await settle(tester);
        expect(find.byType(RawImage), findsWidgets);
        expectNoOverflow(tester);

        // Every problem has its words and fits.
        final context = tester.element(find.byType(ListView));
        for (final problem in PrinterProblem.values) {
          showPrinterProblem(context, problem);
          await tester.pumpAndSettle();
          expect(find.textContaining('printer.'), findsNothing);
          expectNoOverflow(tester);
          Navigator.of(context, rootNavigator: true).pop();
          await tester.pumpAndSettle();
        }
      });
    }
    testWidgets('the saved BL with "Imprimer" at 360 dp, $locale', (
      tester,
    ) async {
      await openSale(tester, locale: locale);
      expect(button, findsOneWidget);
      expect(tester.getSize(button).height, greaterThanOrEqualTo(48));
      expectNoOverflow(tester);
    });
  }
}
