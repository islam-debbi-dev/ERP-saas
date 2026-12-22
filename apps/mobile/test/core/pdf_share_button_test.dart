import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/share/pdf_share_button.dart';

import '../helpers/pump_app.dart';

/// M-18: a PDF button shows a loader and takes no tap while downloading.

/// Answers each request only when the test says so.
class HeldAdapter implements HttpClientAdapter {
  final List<Completer<ResponseBody>> waiting = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) {
    final answer = Completer<ResponseBody>();
    waiting.add(answer);
    return answer.future;
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  late HeldAdapter api;
  late List<String> shared;

  setUp(() {
    api = HeldAdapter();
    shared = [];
    getIt.registerSingleton<ApiClient>(
      ApiClient(
        dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
          ..httpClientAdapter = api,
      ),
    );
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(
      const MethodChannel('dev.fluttercommunity.plus/share'),
      (call) async {
        shared.add(call.method);
        return 'ok';
      },
    );
    messenger.setMockMethodCallHandler(
      const MethodChannel('plugins.flutter.io/path_provider'),
      (call) async => Directory.systemTemp.path,
    );
  });
  tearDown(() => getIt.reset());

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 15)),
      );
      await tester.pump(const Duration(milliseconds: 50));
    }
  }

  Future<void> tapTwice(WidgetTester tester) async {
    await tester.tap(find.byType(PdfShareButton));
    await tester.tap(find.byType(PdfShareButton));
    await settle(tester);
    // Once more after the loader is drawn.
    await tester.tap(find.byType(PdfShareButton), warnIfMissed: false);
    await settle(tester);
  }

  testWidgets('busy while downloading, ready again after a failure and a '
      'success', (tester) async {
    await pumpScreen(
      tester,
      const Scaffold(
        body: Center(
          child: PdfShareButton(
            label: 'PDF',
            path: '/documents/TR/t1/pdf',
            fileName: 'm18-test.pdf',
          ),
        ),
      ),
      locale: 'fr',
    );

    await tapTwice(tester);
    expect(api.waiting, hasLength(1), reason: 'one download');
    expect(find.text('PDF'), findsNothing, reason: 'the loader took over');

    api.waiting.last.complete(ResponseBody.fromString('{}', 500));
    await settle(tester);
    expect(find.text('PDF'), findsOneWidget, reason: 'restored after failure');

    await tapTwice(tester);
    expect(api.waiting, hasLength(2));
    expect(find.text('PDF'), findsNothing);
    api.waiting.last.complete(ResponseBody.fromBytes([37, 80, 68, 70], 200));
    // Sharing writes a real file first: slower on a busy machine.
    for (var i = 0; i < 40 && find.text('PDF').evaluate().isEmpty; i++) {
      await settle(tester);
    }
    expect(find.text('PDF'), findsOneWidget, reason: 'restored after success');
    expect(shared, hasLength(1));
  });
}
