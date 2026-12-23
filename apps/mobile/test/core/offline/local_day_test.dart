import 'package:decimal/decimal.dart';
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/geo/geo_fix.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/network/api_result.dart';
import 'package:orvynt_starter/core/offline/day_store.dart' hide Json;
import 'package:orvynt_starter/core/offline/local_answers.dart';
import 'package:orvynt_starter/core/offline/offline_clock.dart';
import 'package:orvynt_starter/core/offline/offline_db.dart';
import 'package:orvynt_starter/core/offline/offline_queue.dart';
import 'package:orvynt_starter/core/offline/offline_rules.dart';
import 'package:orvynt_starter/features/catalog/data/repo/catalog_repository.dart';
import 'package:orvynt_starter/features/clients/data/repo/clients_repository.dart';
import 'package:orvynt_starter/features/clients/logic/client_detail_cubit.dart';
import 'package:orvynt_starter/features/sales/data/models/pricing.dart';
import 'package:orvynt_starter/features/sales/data/repo/sales_repository.dart';
import 'package:orvynt_starter/features/today/data/repo/today_repository.dart';
import 'package:orvynt_starter/features/truck/data/truck_repository.dart';

import '../../helpers/day_fixture.dart';
import '../../helpers/fake_offline_api.dart';

T ok<T>(ApiResult<T> r) => (r as Success<T>).data;
String codeOf(ApiResult<Object?> r) => (r as Failure<Object?>).error.code;
Decimal dec(String v) => Decimal.parse(v);

void main() {
  late FakeOfflineApi api;
  late ApiClient client;
  late OfflineDb db;
  late OfflineQueue queue;
  late DayStore store;
  late LocalAnswers answers;
  late DateTime now;
  var noLink = false;
  var moved = 0;

  setUp(() async {
    now = DateTime.utc(2026, 12, 22, 7, 42);
    noLink = false;
    moved = 0;
    api = FakeOfflineApi()..sync = dayFixture(now);
    client = api.client;
    db = OfflineDb(NativeDatabase.memory());
    queue = OfflineQueue(
      db,
      client,
      clock: OfflineClock(db, device: () => now),
      answerWait: const Duration(seconds: 1),
    );
    await queue.open();
    store = DayStore(queue, client);
    answers = LocalAnswers(
      store,
      queue,
      noLink: () => noLink,
      onTruckMoved: () => moved++,
      wait: const Duration(milliseconds: 500),
    );
    client.local = answers;
  });
  tearDown(() => queue.close());

  Future<void> goOffline() async {
    expect(await store.download(), isNull);
    api.net = Net.down;
    noLink = true;
  }

  /// A sale of [cartons] of p1 from the truck, priced as the phone prices it.
  Future<OfflineDraft> saleOf(
    String cartons, {
    String? clientId = c1,
    String paid = '0',
    String discount = '0',
    Json geo = const {'isMocked': false},
  }) async {
    final lines = [
      {
        'productId': 'p1',
        'unitId': 'u-crt',
        'qty': cartons,
        'discountPct': discount,
      },
    ];
    final p = ok(
      await SalesRepository(client).preview(clientId: clientId, lines: lines),
    );
    final due = p.totalTtc - dec(paid);
    return OfflineDraft(
      kind: OfflineKind.sale,
      path: '/sales/quick',
      clientId: clientId,
      amount: p.totalTtc.toString(),
      body: {
        'clientId': clientId,
        'lines': lines,
        'warehouseId': truckId,
        'geo': geo,
      },
      offline: {
        'expectedTtc': p.totalTtc.toString(),
        'lines': [
          for (final l in p.lines)
            {
              'productId': l.productId,
              'unitId': l.unitId,
              'qty': l.qty.toString(),
              'factorToBase': l.factorToBase.toString(),
              'discountPct': l.discountPct.toString(),
              'promotionId': l.promotion?.id,
            },
        ],
      },
      display: {'rest': '$due', 'paid': paid, 'mode': 'ESPECES'},
    );
  }

  Future<OfflineOutcome> sell(
    OfflineDraft d, {
    GeoFix? fix,
    String paid = '0',
    Set<String> permissions = const {},
  }) => queue.submit(
    OfflineTicket(),
    () => d,
    whyNotIssue: (op) => OfflineRules(
      store,
      queue,
      can: permissions.contains,
    ).whyNotSale(op, ttc: dec(d.amount!), paid: dec(paid), fix: fix),
  );

  group('the download', () {
    test('is complete or nothing; the next one costs no body', () async {
      api.onSync = (name) {
        if (name == 'clients') api.net = Net.down;
      };
      expect((await store.download())!.isOffline, isTrue);
      expect(store.current, isNull);
      expect(await db.select(db.dayDatasets).get(), isEmpty);

      api
        ..onSync = null
        ..net = Net.up;
      expect(await store.download(), isNull);
      expect(store.usable, isTrue);
      expect(store.label, '08:42');
      final day = store.current!;

      now = now.add(const Duration(hours: 1));
      expect(await store.download(), isNull);
      expect(store.label, '09:42');
      expect(store.current!.clients.length, day.clients.length);
    });

    test('a cut leaves the earlier day whole, also after a restart', () async {
      await store.download();
      api
        ..syncVersion = 2
        ..sync['catalog'] = {'items': <Json>[]}
        ..onSync = (name) {
          if (name == 'day') api.net = Net.down;
        };
      expect(await store.download(), isNotNull);
      final again = DayStore(queue, client);
      await again.load();
      expect(again.current!.products, hasLength(2));
    });

    test('pages; data that moves between two pages starts again', () async {
      api.pageSize = 1;
      var moved = false;
      api.onSync = (name) {
        if (name == 'clients' && api.syncReads.last == 'clients' && !moved) {
          moved = true;
          api.syncVersion = 2;
        }
      };
      expect(await store.download(), isNull);
      expect(moved, isTrue);
      expect(store.current!.clients.map((c) => c['id']), [c1, c2]);
    });

    test('older than 24 h: not enough to sell', () async {
      await store.download();
      now = now.add(const Duration(hours: 23, minutes: 59));
      expect(store.usable, isTrue);
      now = now.add(const Duration(minutes: 1));
      expect(store.usable, isFalse);
    });

    test('another phone has the same 4 characters: others are taken', () async {
      final before = queue.prefix;
      api.sync['day']!['prefixTaken'] = true;
      await store.download();
      expect(queue.prefix, isNot(before));
    });
  });

  group('when the network does not answer', () {
    test('with a connection the API answers, as today', () async {
      await store.download();
      await TodayRepository(client).today();
      expect(api.gets, ['/me/today']);
      expect(answers.serving.value, isFalse);
    });

    test('slow: the phone answers after the wait, then at once', () async {
      await store.download();
      api.net = Net.slow;
      final repo = TruckRepository(client);
      expect(ok(await repo.myDay()).stock.single.qtyBase, dec('480'));
      expect(answers.serving.value, isTrue);
      expect(api.gets, hasLength(1));
      await repo.myDay();
      expect(api.gets, hasLength(1), reason: 'no new wait within the minute');
      now = now.add(const Duration(minutes: 2));
      api.answerNow();
      await repo.myDay();
      expect(api.gets, hasLength(2));
      expect(answers.serving.value, isFalse);
    });

    test(
      'a list the phone does not have never holds the client page',
      () async {
        await store.download();
        api.net = Net.slow;
        final watch = Stopwatch()..start();
        final page = ClientDetailCubit(ClientsRepository(client), c1);
        addTearDown(page.close);
        await page.load();
        expect(page.state.data!.client.id, c1);
        expect(page.state.data!.unpaidFailed, isTrue);
        expect(page.state.data!.salesFailed, isTrue);
        expect(watch.elapsed, lessThan(const Duration(seconds: 2)));
      },
    );

    test('slow but alive: an optional list is waited for', () async {
      await store.download();
      api
        ..online = {'late': true}
        ..net = Net.slow;
      final list = client.getOptional<Object?>('/sales');
      await Future<void>.delayed(answers.wait * 3);
      api.answerNow();
      expect(ok(await list), {'late': true});
    });

    test('a chargement seen online downloads the day again', () async {
      await store.download();
      final mine = api.sync['day']!['myDay'] as Json;
      api.online = mine;
      final repo = TruckRepository(client);
      await repo.myDay();
      expect(moved, 0);
      api.online = {
        ...mine,
        'transfers': [
          {'id': 't1'},
        ],
      };
      await repo.myDay();
      expect(moved, 1);
    });

    test(
      'nothing downloaded, or a screen not covered: the usual error',
      () async {
        api.net = Net.down;
        noLink = true;
        expect(codeOf(await TodayRepository(client).today()), 'offline');
        api.net = Net.up;
        await store.download();
        api.net = Net.down;
        final clients = ClientsRepository(client);
        expect(codeOf(await clients.unpaidDocuments(c1)), 'offline');
        expect(
          codeOf(await client.post<Object?>('/clients', data: {'name': 'X'})),
          'offline',
          reason: 'a write is never answered by the phone',
        );
      },
    );

    test("yesterday's tournée is not shown as today's", () async {
      await goOffline();
      now = now.add(const Duration(hours: 20));
      expect(codeOf(await TodayRepository(client).today()), 'offline');
    });
  });

  group('the figures', () {
    test('clients: search, debtors, pages, nearby', () async {
      await goOffline();
      final repo = ClientsRepository(client);
      Future<List<String>> names({String? search, bool debt = false}) async => [
        for (final c in ok(
          await repo.list(search: search, debtorsOnly: debt),
        ).items)
          c.name,
      ];
      expect(await names(), hasLength(2));
      expect(await names(search: 'zohra'), ['Épicerie Zohra']);
      expect(await names(search: '0550 12'), ['Supérette El Baraka']);
      expect(await names(debt: true), ['Supérette El Baraka']);
      final near = ok(
        await repo.nearby(
          GeoFix(lat: 36.7505, lng: 3.05, accuracyM: 5, capturedAt: now),
        ),
      );
      expect(near.items.single.id, c1);
      expect(near.items.single.distanceM, 56);
      expect(codeOf(await repo.get(truckId.padRight(36, '0'))), 'offline');
      expect(codeOf(await repo.get(c1.replaceAll('1', '9'))), 'NOT_FOUND');
    });

    test('catalogue: search, scan, unknown barcode', () async {
      await goOffline();
      final repo = CatalogRepository(client);
      expect(ok(await repo.products(search: 'JUS')).items.single.id, 'p2');
      final hit = ok(await repo.byBarcode('6130000000011'));
      expect([hit.product.id, hit.unit.unitId], ['p1', 'u-pce']);
      expect(codeOf(await repo.byBarcode('999')), 'NOT_FOUND');
    });

    test(
      'a promotion is priced on the phone, by the level of the client',
      () async {
        await goOffline();
        Future<PricingPreview> price(String? id, String qty) async => ok(
          await SalesRepository(client).preview(
            clientId: id,
            lines: [
              {'productId': 'p1', 'unitId': 'u-crt', 'qty': qty},
            ],
          ),
        );
        final p = await price(c1, '20');
        expect(p.totalHt, dec('19200'));
        expect(p.totalTtc, dec('22848'));
        expect(p.lines.last.isFree, isTrue);
        expect(p.lines.last.qty, dec('2'));
        expect((await price(c2, '1')).totalHt, dec('900'));
        expect((await price(null, '1')).totalHt, dec('960'));
      },
    );

    test(
      'balance, truck, cash and tournée follow what the phone did',
      () async {
        await goOffline();
        // 10 cartons + 1 free = 264 pièces; 11 424 TTC, 1 424 paid in cash.
        final sale = await sell(await saleOf('10', paid: '1424'), paid: '1424');
        final op = (sale as OfflineIssued).op;
        await queue.submit(
          OfflineTicket(),
          () => const OfflineDraft(
            kind: OfflineKind.payment,
            path: '/payments',
            body: {'clientId': c1, 'amount': '5000.00'},
            clientId: c1,
            amount: '5000.00',
            display: {'mode': 'ESPECES'},
          ),
        );
        await queue.submit(
          OfflineTicket(),
          () => OfflineDraft(
            kind: OfflineKind.visit,
            path: '/visits',
            body: {'clientId': c1, 'saleId': OfflineQueue.localId(op.opId)},
            clientId: c1,
          ),
        );
        Future<void> check() async {
          final c = ok(await ClientsRepository(client).get(c1));
          expect(c.balance, dec('50000'));
          final day = ok(await TruckRepository(client).myDay());
          expect(day.stock.single.qtyBase, dec('216'));
          expect(day.expected.total, dec('6524'));
          expect(day.expected.fromSales, dec('1524'));
          final stock = ok(await CatalogRepository(client).stockOf(truckId));
          expect(stock['p1'], dec('216'));
        }

        await check();
        final today = ok(await TodayRepository(client).today());
        expect(today.visited, 1);
        expect(today.stops.single.balance, dec('50000'));
        expect(today.stops.single.today.saleId, OfflineQueue.localId(op.opId));

        // Sent, not downloaded again: the same figures.
        api.net = Net.up;
        await queue.drain(force: true);
        expect(await queue.waiting(), isEmpty);
        await check();

        // Downloaded again: the API's figures contain them, they count once.
        final refs = [for (final d in api.documents.keys) d];
        api
          ..sync = dayFixture(now, recorded: refs)
          ..syncVersion = 2;
        await store.download();
        final c = ok(await ClientsRepository(client).get(c1));
        expect(c.balance, dec('45000'));
        final day = ok(await TruckRepository(client).myDay());
        expect(day.stock.single.qtyBase, dec('480'));
      },
    );
  });

  group('refused in front of the client', () {
    Future<String?> refusal(Future<OfflineOutcome> end) async =>
        switch (await end) {
          OfflineRefused(:final error) => error.code,
          OfflineIssued() => null,
          _ => 'other',
        };
    Future<void> prepare(Json settings) async {
      api.sync = dayFixture(now, settings: settings);
      await goOffline();
    }

    test('no day on the phone', () async {
      await store.download();
      api.net = Net.down;
      now = now.add(const Duration(hours: 25));
      expect(await refusal(sell(_plain)), OfflineCode.dayMissing);
    });

    test(
      'truck stock in mode BLOCK, free units and earlier sales counted',
      () async {
        await prepare({'negativeStockMode': 'BLOCK'});
        expect(await refusal(sell(await saleOf('10'))), isNull);
        // 480 - 264 = 216 left: 9 cartons, not 10.
        final no = await sell(await saleOf('10')) as OfflineRefused;
        expect(no.error.code, 'STOCK_INSUFFICIENT');
        expect(no.error.detail('available'), '216.000');
        expect(await refusal(sell(await saleOf('9'))), isNull);
      },
    );

    test('in mode WARN the stock and the plafond do not stop him', () async {
      await prepare({});
      expect(await refusal(sell(await saleOf('30'))), isNull);
    });

    test('plafond in mode BLOCK, with what was sold since', () async {
      await prepare({'creditLimitMode': 'BLOCK'});
      // 45 000 of 50 000: 4 cartons are 4 569.60.
      expect(await refusal(sell(await saleOf('4'))), isNull);
      final no = await sell(await saleOf('1')) as OfflineRefused;
      expect(no.error.code, 'CREDIT_LIMIT_EXCEEDED');
      expect(no.error.detail('balance'), '49569.60');
      expect(
        await refusal(
          sell(await saleOf('1', paid: '1142.40'), paid: '1142.40'),
        ),
        isNull,
      );
      expect(await refusal(sell(await saleOf('9', clientId: c2))), isNull);
    });

    test('a remise above the ceiling, without the right', () async {
      await prepare({});
      final d = await saleOf('1', discount: '6');
      expect(await refusal(sell(d)), 'PRICE_OVERRIDE_FORBIDDEN');
      expect(
        await refusal(sell(d, permissions: {Permission.discountAboveX})),
        isNull,
      );
      expect(await refusal(sell(await saleOf('1', discount: '5'))), isNull);
    });

    test('position: required, far, faked, note', () async {
      await prepare({
        'geoCheckEnabled': true,
        'geoCheckMode': 'BLOCK',
        'geoPositionRequired': true,
      });
      GeoFix at(double lat, {bool mocked = false, double accuracy = 10}) =>
          GeoFix(
            lat: lat,
            lng: 3.05,
            accuracyM: accuracy,
            capturedAt: now,
            isMocked: mocked,
          );
      final d = await saleOf('1');
      expect(await refusal(sell(d)), 'GEO_POSITION_REQUIRED');
      expect(await refusal(sell(d, fix: at(36.80))), 'GEO_TOO_FAR');
      expect(
        await refusal(sell(d, fix: at(36.75, mocked: true))),
        'GEO_MOCKED',
      );
      expect(
        await refusal(sell(d, fix: at(36.75, accuracy: 900))),
        'GEO_NOTE_REQUIRED',
      );
      expect(await refusal(sell(d, fix: at(36.7505))), isNull);
      final noted = await saleOf(
        '1',
        geo: const {'isMocked': false, 'note': 'Client au marché'},
      );
      expect(await refusal(sell(noted, fix: at(36.75, accuracy: 900))), isNull);
      // Without a point on file there is nothing to compare; the comptoir neither.
      final other = await saleOf('1', clientId: c2);
      expect(await refusal(sell(other, fix: at(36.80))), isNull);
    });
  });
}

const _plain = OfflineDraft(
  kind: OfflineKind.sale,
  path: '/sales/quick',
  body: {'clientId': c1},
  offline: {'lines': <Object>[]},
  clientId: c1,
  amount: '100.00',
  display: {'rest': '100.00'},
);
