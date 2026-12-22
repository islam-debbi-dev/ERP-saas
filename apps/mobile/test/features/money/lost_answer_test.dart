import 'dart:convert';
import 'dart:io';

import 'package:decimal/decimal.dart';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/geo/geo_fix.dart';
import 'package:orvynt_starter/core/helpers/client_changes.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/network/api_error.dart';
import 'package:orvynt_starter/core/network/api_result.dart';
import 'package:orvynt_starter/core/network/error_messages.dart';
import 'package:orvynt_starter/core/network/idempotency_key.dart';
import 'package:orvynt_starter/core/network/money_action.dart';
import 'package:orvynt_starter/features/clients/data/repo/clients_repository.dart';
import 'package:orvynt_starter/features/clients/logic/client_detail_cubit.dart';
import 'package:orvynt_starter/features/delivery/logic/delivery_cubit.dart';
import 'package:orvynt_starter/features/orders/data/repo/orders_repository.dart';
import 'package:orvynt_starter/features/payments/data/repo/payments_repository.dart';
import 'package:orvynt_starter/features/payments/logic/versement_cubit.dart';
import 'package:orvynt_starter/features/sales/data/repo/sales_repository.dart';
import 'package:orvynt_starter/features/sales/logic/sale_basket_cubit.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/fixtures.dart';
import '../delivery/delivery_test.dart' as delivery;
import '../payments/versement_test.dart' as versement;
import '../sales/sale_basket_test.dart' as sale;

Decimal d(String v) => Decimal.parse(v);

/// A different position at every read, like a phone that moves a little.
GeoFix moving(int i) => GeoFix(
  lat: 35.7 + i / 1000,
  lng: 4.5 + i / 1000,
  accuracyM: 10.0 + i,
  capturedAt: DateTime.utc(2026, 12, 21, 22, i),
);

/// The API's rule (idempotency.interceptor.ts): the first request with a key
/// is saved; the same key and body replays it; the same key with another
/// body is IDEMPOTENCY_KEY_REUSED. [refuse] answers before anything is saved
/// (a refusal releases the key); [lose] replaces the answer of a request the
/// server did save (the connection drops on the way back).
class IdemServer {
  IdemServer(this.path, this.saved);

  final String path;
  final Object Function() saved;
  final Map<String, String> _bodies = {};
  final List<FakeReply> refuse = [];
  final List<FakeReply> lose = [];
  int documents = 0;

  FakeReply? handle(RequestOptions o) {
    if (o.path != path) return null;
    final key = o.headers[IdempotencyKey.header] as String;
    final body = jsonEncode(o.data);
    final first = _bodies[key];
    if (first != null && first != body) {
      return const FakeReply(409, {
        'code': 'IDEMPOTENCY_KEY_REUSED',
        'message': 'other body',
      });
    }
    if (first == null && refuse.isNotEmpty) return refuse.removeAt(0);
    if (first == null) {
      _bodies[key] = body;
      documents++;
    }
    return lose.isNotEmpty ? lose.removeAt(0) : FakeReply(201, saved());
  }
}

/// The ways an answer gets lost after the server saved.
final lostAnswers = <String, FakeReply>{
  'connection dropped': const FakeReply.error(
    SocketException('Connection reset by peer'),
  ),
  'proxy 502 page': const FakeReply(502, '<html>Bad gateway</html>'),
  'timeout': const FakeReply.fail(DioExceptionType.receiveTimeout),
  'unreadable 2xx': const FakeReply(201, {'unexpected': true}),
};

const fast = MoneyActionRunner(
  askGeoNote: _noNote,
  inProgressWait: Duration.zero,
);
Future<String?> _noNote(ApiError _) async => null;

ApiClient apiOf(FakeAdapter a) => ApiClient(
  dio: Dio(BaseOptions(baseUrl: 'http://api.test'))..httpClientAdapter = a,
);

/// Every request to [path]: one key, byte for byte the same body.
void expectSameRequest(FakeAdapter api, String path, {int count = 2}) {
  final posts = api.sent.where((r) => r.path == path).toList();
  expect(posts, hasLength(count));
  final key = posts.first.headers[IdempotencyKey.header];
  expect(key, isNotNull);
  for (final p in posts) {
    expect(p.headers[IdempotencyKey.header], key);
    expect(p.bytes, isNotNull);
    expect(listEquals(p.bytes, posts.first.bytes), isTrue);
  }
}

// ------------------------------------------------------------------ flows

class SaleFlow {
  SaleFlow() {
    api = FakeAdapter((o) {
      if (o.path == '/pricing/preview') {
        return FakeReply(200, sale.previewOf('2.000', '1920.00', '2284.80'));
      }
      return server.handle(o) ?? const FakeReply(404, {'code': 'NOT_FOUND'});
    });
    cubit = SaleBasketCubit(
      SalesRepository(apiOf(api)),
      client: sale.client,
      debounce: const Duration(hours: 1),
    )..add(sale.product, sale.carton, d('2'));
  }

  final server = IdemServer('/sales/quick', saleResultJson);
  late final FakeAdapter api;
  late final SaleBasketCubit cubit;
  var _reads = 0;

  Future<Object?> submit([MoneyActionRunner runner = fast]) =>
      cubit.submit(truckId: 'v1', geo: moving(++_reads), runner: runner);
}

class VersementFlow {
  VersementFlow() {
    api = FakeAdapter((o) {
      if (o.path.endsWith('unpaid-documents')) {
        return FakeReply(200, [unpaidJson()]);
      }
      return server.handle(o) ?? const FakeReply(404, {'code': 'NOT_FOUND'});
    });
    final client = apiOf(api);
    cubit = VersementCubit(
      PaymentsRepository(client),
      ClientsRepository(client),
      clientId: 'c1',
    )..setAmount(d('10'));
  }

  final server = IdemServer('/payments', versement.paymentJson);
  late final FakeAdapter api;
  late final VersementCubit cubit;
  var _reads = 0;

  Future<Object?> submit([MoneyActionRunner runner = fast]) =>
      cubit.submit(geo: moving(++_reads), runner: runner);
}

class DeliveryFlow {
  DeliveryFlow() {
    api = FakeAdapter((o) {
      if (o.path == '/orders/o1') {
        return FakeReply(200, delivery.deliveryOrderJson());
      }
      if (o.path == '/sales/sale-1') {
        return FakeReply(200, saleResultJson()['sale']);
      }
      return server.handle(o) ?? const FakeReply(404, {'code': 'NOT_FOUND'});
    });
    final client = apiOf(api);
    cubit = DeliveryCubit(
      OrdersRepository(client),
      SalesRepository(client),
      orderId: 'o1',
    );
  }

  final server = IdemServer(
    '/orders/o1/deliver',
    () => delivery.deliverResultJson(),
  );
  late final FakeAdapter api;
  late final DeliveryCubit cubit;
  var _reads = 0;

  Future<Object?> submit([MoneyActionRunner runner = fast]) =>
      cubit.submit(geo: moving(++_reads), runner: runner);
}

void main() {
  group('outcome of a failed money request', () {
    ApiError server(int status, String code) =>
        ApiError(kind: ApiErrorKind.server, code: code, statusCode: status);

    test('no API answer: unknown, never "not saved"', () {
      for (final kind in [
        ApiErrorKind.offline,
        ApiErrorKind.network,
        ApiErrorKind.timeout,
        ApiErrorKind.cancelled,
        ApiErrorKind.unknown,
      ]) {
        expect(
          doubtOf(ApiError.local(kind), wasInDoubt: false),
          MoneyDoubt.unknown,
          reason: kind.name,
        );
      }
      // A proxy page has no API code.
      final page = ApiError.fromResponse(
        Response<dynamic>(
          requestOptions: RequestOptions(path: '/x'),
          statusCode: 502,
          data: '<html>Bad gateway</html>',
        ),
      );
      expect(page.fromApi, isFalse);
      expect(doubtOf(page, wasInDoubt: false), MoneyDoubt.unknown);
      expect(
        doubtOf(ApiError.unexpected(), wasInDoubt: false),
        MoneyDoubt.unknown,
      );
    });

    test('an API refusal is known: nothing was saved', () {
      for (final e in [
        server(409, 'STOCK_INSUFFICIENT'),
        server(422, 'CREDIT_LIMIT_EXCEEDED'),
        server(400, 'VALIDATION_FAILED'),
        server(503, 'SERVER_BUSY'),
        server(403, 'FORBIDDEN'),
      ]) {
        expect(doubtOf(e, wasInDoubt: false), MoneyDoubt.none, reason: e.code);
      }
    });

    test('in progress stays unknown; key reused and 500 must be checked', () {
      expect(
        doubtOf(
          server(409, 'IDEMPOTENCY_REQUEST_IN_PROGRESS'),
          wasInDoubt: false,
        ),
        MoneyDoubt.unknown,
      );
      expect(
        doubtOf(server(409, 'IDEMPOTENCY_KEY_REUSED'), wasInDoubt: false),
        MoneyDoubt.check,
      );
      expect(
        doubtOf(server(500, 'INTERNAL_ERROR'), wasInDoubt: false),
        MoneyDoubt.check,
      );
    });

    test('a refusal before the idempotency step keeps an earlier doubt', () {
      for (final e in [
        server(401, 'UNAUTHENTICATED'),
        server(403, 'FORBIDDEN'),
        server(429, 'TOO_MANY_REQUESTS'),
        server(503, 'SERVER_BUSY'),
      ]) {
        expect(
          doubtOf(e, wasInDoubt: true),
          MoneyDoubt.unknown,
          reason: e.code,
        );
      }
      // The handler ran again and refused: the first try was not saved.
      expect(
        doubtOf(server(409, 'STOCK_INSUFFICIENT'), wasInDoubt: true),
        MoneyDoubt.none,
      );
    });
  });

  group('M-01: a connection cut is a network error', () {
    test('socket, HTTP and TLS failures map to network', () {
      for (final error in <Object>[
        const SocketException('Connection reset by peer'),
        const HttpException('Connection closed before full header'),
        const HandshakeException('Handshake error'),
      ]) {
        final e = ApiError.fromDio(
          DioException(
            requestOptions: RequestOptions(path: '/x'),
            error: error,
          ),
        );
        expect(e.kind, ApiErrorKind.network, reason: '$error');
        expect(e.isOffline, isTrue);
        expect(ErrorMessages.keyFor(e), 'errors.network');
      }
      // Anything else stays unknown.
      expect(
        ApiError.fromDio(
          DioException(
            requestOptions: RequestOptions(path: '/x'),
            error: StateError('bug'),
          ),
        ).kind,
        ApiErrorKind.unknown,
      );
    });

    test('through the real client, a dropped socket is network', () async {
      final api = FakeAdapter(
        (_) => const FakeReply.error(SocketException('Connection reset')),
      );
      final r = await apiOf(api).post<Object?>('/x', data: {'a': 1});
      expect((r as Failure).error.kind, ApiErrorKind.network);
    });
  });

  group('lost answer: the retry sends the same key and the same bytes', () {
    for (final entry in lostAnswers.entries) {
      test('sale, ${entry.key}', () async {
        final f = SaleFlow();
        f.server.lose.add(entry.value);
        expect(await f.submit(), isNull);
        expect(f.cubit.state.doubt, MoneyDoubt.unknown);
        expect(f.cubit.state.locked, isTrue);
        final saved = await f.submit();
        expect(saved, isNotNull);
        expect(f.cubit.state.doubt, MoneyDoubt.none);
        expect(f.server.documents, 1);
        expectSameRequest(f.api, '/sales/quick');
        await f.cubit.close();
      });

      test('versement, ${entry.key}', () async {
        final f = VersementFlow();
        f.server.lose.add(entry.value);
        expect(await f.submit(), isNull);
        expect(f.cubit.state.doubt, MoneyDoubt.unknown);
        expect(await f.submit(), isNotNull);
        expect(f.server.documents, 1);
        expectSameRequest(f.api, '/payments');
        await f.cubit.close();
      });

      test('delivery, ${entry.key}', () async {
        final f = DeliveryFlow();
        await f.cubit.load();
        f.server.lose.add(entry.value);
        expect(await f.submit(), isNull);
        expect(f.cubit.state.doubt, MoneyDoubt.unknown);
        expect(f.cubit.state.canSubmit, isTrue);
        expect(await f.submit(), isNotNull);
        expect(f.cubit.state.delivered, isNotNull);
        expect(f.server.documents, 1);
        expectSameRequest(f.api, '/orders/o1/deliver');
        await f.cubit.close();
      });
    }

    test('in progress: waits and sends the same request again', () async {
      final f = SaleFlow();
      f.server.lose.add(
        const FakeReply(409, {
          'code': 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
          'message': 'busy',
        }),
      );
      expect(await f.submit(), isNotNull);
      expect(f.server.documents, 1);
      expectSameRequest(f.api, '/sales/quick');
      await f.cubit.close();
    });

    test(
      'still in progress after the resends: unknown, same request',
      () async {
        final f = VersementFlow();
        for (var i = 0; i <= MoneyActionRunner.maxInProgress; i++) {
          f.server.lose.add(
            const FakeReply(409, {
              'code': 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
              'message': 'busy',
            }),
          );
        }
        expect(await f.submit(), isNull);
        expect(f.cubit.state.doubt, MoneyDoubt.unknown);
        expect(await f.submit(), isNotNull);
        expectSameRequest(
          f.api,
          '/payments',
          count: MoneyActionRunner.maxInProgress + 2,
        );
        await f.cubit.close();
      },
    );

    test('a double tap sends once', () async {
      final f = SaleFlow();
      final first = f.submit();
      final second = f.submit();
      expect(await second, isNull);
      expect(await first, isNotNull);
      expect(f.api.sent.where((r) => r.path == '/sales/quick'), hasLength(1));
      await f.cubit.close();
    });
  });

  group('while the outcome is unknown the form is locked', () {
    test('sale: lines, payment and client do not change', () async {
      final f = SaleFlow();
      f.server.lose.add(lostAnswers['timeout']!);
      await f.submit();
      final lines = f.cubit.state.lines;
      f.cubit
        ..add(sale.product, sale.piece, d('5'))
        ..increment(0)
        ..setPaid(d('100'))
        ..setClient(null);
      expect(f.cubit.state.lines, same(lines));
      expect(f.cubit.state.paid, isNull);
      expect(f.cubit.state.client, isNotNull);
      await f.cubit.close();
    });

    test('versement: amount and mode do not change', () async {
      final f = VersementFlow();
      f.server.lose.add(lostAnswers['connection dropped']!);
      await f.submit();
      f.cubit.setAmount(d('99'));
      expect(f.cubit.state.form.amount, d('10'));
      await f.cubit.close();
    });

    test('delivery: quantities do not change', () async {
      final f = DeliveryFlow();
      await f.cubit.load();
      f.server.lose.add(lostAnswers['proxy 502 page']!);
      await f.submit();
      final line = f.cubit.state.form!.paidLines.first;
      final before = f.cubit.state.form!.qtyOf(line);
      f.cubit.deliverNone(line);
      expect(f.cubit.state.form!.qtyOf(line), before);
      await f.cubit.close();
    });
  });

  group('known refusal: the form opens again', () {
    test('stock short: the user edits and the new body goes', () async {
      final f = SaleFlow();
      f.server.refuse.add(
        const FakeReply(409, {
          'code': 'STOCK_INSUFFICIENT',
          'message': 'short',
          'details': {'productId': 'p1', 'available': '24'},
        }),
      );
      expect(await f.submit(), isNull);
      expect(f.cubit.state.doubt, MoneyDoubt.none);
      expect(f.cubit.state.locked, isFalse);
      f.cubit.setQty(0, d('1'));
      expect(await f.submit(), isNotNull);
      final posts = f.api.sent.where((r) => r.path == '/sales/quick').toList();
      expect(posts, hasLength(2));
      expect(
        posts[1].headers[IdempotencyKey.header],
        posts[0].headers[IdempotencyKey.header],
      );
      expect(((posts[0].body as Map)['lines'] as List).first['qty'], '2.000');
      expect(((posts[1].body as Map)['lines'] as List).first['qty'], '1.000');
      expect(f.server.documents, 1);
      await f.cubit.close();
    });

    test(
      'GEO_NOTE_REQUIRED then a lost answer: the retry keeps the note',
      () async {
        final f = SaleFlow();
        f.server.refuse.add(
          const FakeReply(422, {
            'code': 'GEO_NOTE_REQUIRED',
            'message': 'note',
            'details': {'status': 'FAR', 'distanceM': 900},
          }),
        );
        f.server.lose.add(lostAnswers['connection dropped']!);
        final runner = MoneyActionRunner(
          askGeoNote: (_) async => 'Client au marché',
          inProgressWait: Duration.zero,
        );
        expect(await f.submit(runner), isNull);
        expect(f.cubit.state.doubt, MoneyDoubt.unknown);
        expect(await f.submit(runner), isNotNull);
        expect(f.server.documents, 1);
        final posts = f.api.sent
            .where((r) => r.path == '/sales/quick')
            .toList();
        expect(posts, hasLength(3));
        final geo0 = (posts[0].body as Map)['geo'] as Map;
        final geo1 = (posts[1].body as Map)['geo'] as Map;
        expect(geo0.containsKey('note'), isFalse);
        expect(geo1['note'], 'Client au marché');
        expect(geo1['lat'], geo0['lat']);
        expect(listEquals(posts[1].bytes, posts[2].bytes), isTrue);
        for (final p in posts) {
          expect(
            p.headers[IdempotencyKey.header],
            posts[0].headers[IdempotencyKey.header],
          );
        }
        await f.cubit.close();
      },
    );

    test('key reused or a 500: check the list, nothing sent again', () async {
      for (final reply in const [
        FakeReply(409, {'code': 'IDEMPOTENCY_KEY_REUSED', 'message': 'x'}),
        FakeReply(500, {'code': 'INTERNAL_ERROR', 'message': 'x'}),
      ]) {
        final f = VersementFlow();
        f.server.refuse.add(reply);
        expect(await f.submit(), isNull);
        expect(f.cubit.state.doubt, MoneyDoubt.check);
        expect(f.cubit.key.value, isNotEmpty);
        final key = f.cubit.key.value;
        expect(await f.submit(), isNull);
        expect(f.api.sent.where((r) => r.path == '/payments'), hasLength(1));
        // The key is never renewed silently.
        expect(f.cubit.key.value, key);
        await f.cubit.close();
      }
    });
  });

  group('M-14: the client is read again after a money action', () {
    test(
      'a versement, saved or maybe saved, reloads the client page',
      () async {
        var reads = 0;
        final pageApi = FakeAdapter((o) {
          if (o.path == '/clients/c1') {
            reads++;
            return FakeReply(200, clientJson());
          }
          return const FakeReply(200, <Object>[]);
        });
        final page = ClientDetailCubit(ClientsRepository(apiOf(pageApi)), 'c1');
        await page.load();
        expect(reads, 1);

        final f = VersementFlow();
        f.server.lose.add(lostAnswers['timeout']!);
        await f.submit();
        await pumpEventQueue();
        expect(reads, 2, reason: 'maybe saved: read again');
        await f.submit();
        await pumpEventQueue();
        expect(reads, 3, reason: 'saved: read again');

        // Another client's versement does not reload this page.
        ClientChanges.changed('other');
        await pumpEventQueue();
        expect(reads, 3);
        await f.cubit.close();
        await page.close();
      },
    );

    test('a refused versement changes nothing', () async {
      var changes = 0;
      final sub = ClientChanges.stream.listen((_) => changes++);
      final f = VersementFlow();
      f.server.refuse.add(
        const FakeReply(422, {'code': 'VALIDATION_FAILED', 'message': 'x'}),
      );
      await f.submit();
      expect(changes, 0);
      await sub.cancel();
      await f.cubit.close();
    });
  });
}
