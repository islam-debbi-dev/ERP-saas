import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:drift/native.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/helpers/connectivity_services.dart';
import 'package:orvynt_starter/core/models/auth_user.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/core/offline/offline_db.dart';
import 'package:orvynt_starter/core/offline/offline_queue.dart';
import 'package:orvynt_starter/core/offline/offline_service.dart';
import 'package:orvynt_starter/features/load_requests/data/load_requests_repository.dart';
import 'package:orvynt_starter/features/load_requests/logic/my_load_requests_cubit.dart';
import 'package:orvynt_starter/features/truck/data/truck_repository.dart';
import 'package:orvynt_starter/features/truck/logic/truck_day_cubit.dart';
import 'package:orvynt_starter/features/truck/ui/truck_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/day_fixture.dart';
import '../../helpers/eventually.dart';
import '../../helpers/fake_offline_api.dart';
import '../../helpers/pump_app.dart';
import '../load_requests/load_request_fixtures.dart' show TestSession, mineJson;

/// The API of the truck: its stock, and chargements the phone's day never has,
/// so a read that may download always wants to.
class _Api extends FakeOfflineApi {
  _Api() {
    sync = dayFixture(DateTime.now().toUtc());
  }

  String qty = '480.000';
  bool postsDown = false;
  Completer<void>? holdDay;

  int get reads => gets.where((p) => p == '/me/day').length;
  int get downloads => syncReads.where((n) => n == 'day').length;

  Json get _phoneDay => sync['day']!['myDay'] as Json;

  /// The truck changed on the server, for its page and for the next download.
  void truck(String value) {
    qty = value;
    ((_phoneDay['stock'] as List<dynamic>).first as Json)['qtyBase'] = value;
    syncVersion++;
  }

  Json _day() => {
    ..._phoneDay,
    'stock': [
      {
        ...(_phoneDay['stock'] as List<dynamic>).first as Json,
        'unitId': 'u-pce',
        'qtyBase': qty,
      },
    ],
    'transfers': [
      {
        'id': 't1',
        'number': 'TR-1',
        'type': 'LOAD',
        'validatedAt': '2026-12-22T06:30:00.000Z',
        'from': {'id': 'd1', 'name': 'Depot'},
        'to': {'id': 'v1', 'name': 'HD35'},
        'lines': <Object>[],
      },
    ],
  };

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final down = net == Net.down || (postsDown && options.method == 'POST');
    final body = switch (options.path) {
      _ when down => null,
      '/me/day' => _day(),
      '/load-requests/mine' => mineJson(),
      _ => null,
    };
    if (down) {
      throw DioException(
        requestOptions: options,
        type: DioExceptionType.connectionError,
      );
    }
    if (body == null) return super.fetch(options, requestStream, cancelFuture);
    gets.add(options.path);
    if (options.path == '/me/day') await holdDay?.future;
    return ResponseBody.fromString(
      jsonEncode(body),
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }
}

AuthUser _user({bool card = false}) => AuthUser(
  id: 'u1',
  fullName: 'Karim',
  role: Role.seller,
  tenantId: 't',
  tenantName: 'Grossiste Demo',
  edition: 'DISTRIBUTION',
  features: const [Feature.mobileApp, Feature.warehouses, Feature.tournees],
  permissions: card ? const [Permission.loadRequest] : const [],
  offlineModeEnabled: true,
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late _Api api;
  late OfflineService service;
  late TruckRepository repo;

  Future<void> settle([int ms = 150]) =>
      Future<void>.delayed(Duration(milliseconds: ms));

  /// The real service, its first download done.
  Future<void> start({bool card = false}) async {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    api = _Api();
    final client = api.client;
    repo = TruckRepository(client);
    final session = TestSession(_user(card: card));
    service = OfflineService(
      session,
      client,
      ConnectivityService(),
      openDb: (_) => OfflineDb(NativeDatabase.memory()),
    )..start();
    getIt
      ..registerSingleton<OfflineService>(service)
      ..registerSingleton<TruckRepository>(repo);
    if (card) {
      getIt
        ..registerSingleton<LoadRequestsRepository>(
          LoadRequestsRepository(client),
        )
        ..registerSingleton<MyLoadRequestsCubit>(
          MyLoadRequestsCubit(
            getIt<LoadRequestsRepository>(),
            session,
            offline: ValueNotifier(false),
          ),
        );
    }
    await eventually(() => OfflineService.day()?.current != null);
    await settle();
    expect(api.downloads, 1);
  }

  Future<void> stop() async {
    if (getIt.isRegistered<MyLoadRequestsCubit>()) {
      await getIt<MyLoadRequestsCubit>().close();
    }
    await service.dispose();
    await getIt.reset(dispose: false);
  }

  group('cubit', () {
    late TruckDayCubit cubit;
    String? stock() => cubit.state.data?.stock.first.qtyBase.toString();

    setUp(() => start());
    tearDown(() async {
      await cubit.close();
      await stop();
    });

    test(
      'each download is followed by one read, never by a download',
      () async {
        cubit = TruckDayCubit(repo);
        // The truck differs from the phone's day: this one read downloads.
        await cubit.load();
        await eventually(() => api.reads == 2);
        await settle(400);
        expect((api.reads, api.downloads), (2, 2));

        api.truck('240.000');
        await OfflineService.prepareDay();
        await eventually(() => stock() == '240');
        await settle(400);
        expect(stock(), '240');
        expect((api.reads, api.downloads), (3, 3));
      },
    );

    test('two callers of one download: one read', () async {
      cubit = TruckDayCubit(repo);
      await Future.wait([
        OfflineService.prepareDay(),
        OfflineService.prepareDay(),
      ]);
      await settle(400);
      expect(api.reads, api.downloads - 1);
    });

    test('a failed download reads nothing', () async {
      cubit = TruckDayCubit(repo);
      api.net = Net.down;
      expect(await OfflineService.prepareDay(), isNotNull);
      api.net = Net.up;
      await settle();
      expect(api.reads, 0);
    });

    test('closed: it no longer listens', () async {
      cubit = TruckDayCubit(repo);
      await cubit.close();
      await OfflineService.prepareDay();
      await settle();
      expect(api.reads, 0);
    });

    test('what is shown stays while it reads again', () async {
      cubit = TruckDayCubit(repo);
      await cubit.reload();
      final hold = api.holdDay = Completer<void>();
      final reading = cubit.reload();
      expect(cubit.state.loading, isTrue);
      expect(stock(), '480');
      hold.complete();
      await reading;
      expect(cubit.state.loading, isFalse);
    });

    test('an older read that ends last changes nothing', () async {
      cubit = TruckDayCubit(repo);
      final hold = api.holdDay = Completer<void>();
      final old = cubit.reload();
      await eventually(() => api.reads == 1);
      api
        ..holdDay = null
        ..qty = '240.000';
      await cubit.reload();
      expect(stock(), '240');
      hold.complete();
      await old;
      expect(stock(), '240');
    });

    test('an unsent sale stays as it was, and still counts', () async {
      cubit = TruckDayCubit(repo);
      api.postsDown = true;
      final queue = service.queue.value!;
      await queue.submit(
        OfflineTicket(),
        () => const OfflineDraft(
          kind: OfflineKind.sale,
          path: '/sales/quick',
          clientId: c1,
          amount: '100.00',
          body: {'clientId': c1, 'warehouseId': truckId},
          offline: {
            'expectedTtc': '100.00',
            'lines': [
              {
                'productId': 'p1',
                'unitId': 'u-crt',
                'qty': '1',
                'factorToBase': '24.000',
              },
            ],
          },
          display: {'rest': '100.00'},
        ),
      );
      await queue.drain(force: true);
      Future<List<String>> ops() async => [
        for (final o in await queue.db.select(queue.db.offlineOps).get())
          '${o.opId} ${o.body} ${o.idempotencyKey} ${o.ref} ${o.state}',
      ];
      final before = await ops();
      expect(before, hasLength(1));

      api.truck('552.000');
      await OfflineService.prepareDay();
      await eventually(() => stock() == '552');
      expect(await ops(), before);
      expect(await queue.unsentCount(), 1);

      // Without the network: the new day less the sale.
      api.net = Net.down;
      await cubit.reload();
      expect(stock(), '528');
    });
  });

  for (final card in [true, false]) {
    testWidgets('the screen follows a download by itself, card: $card', (
      tester,
    ) async {
      await tester.runAsync(() => start(card: card));
      Future<void> until(bool Function() done) async {
        for (var i = 0; i < 100 && !done(); i++) {
          await tester.runAsync(() => settle(20));
          await tester.pump();
        }
      }

      await pumpScreen(
        tester,
        const TruckScreen(),
        user: _user(card: card),
        size: const Size(360, 2400),
      );
      final old = find.textContaining('480');
      final fresh = find.textContaining('552');
      await until(() => old.evaluate().isNotEmpty);
      expect(old, findsOneWidget);
      expect(
        find.byKey(const Key('load-request-new')),
        card ? findsOneWidget : findsNothing,
      );

      api.truck('552.000');
      await tester.runAsync(OfflineService.prepareDay);
      await until(() => fresh.evaluate().isNotEmpty);
      expect(fresh, findsOneWidget);
      expect(old, findsNothing);

      await tester.pumpWidget(const SizedBox());
      await tester.runAsync(stop);
    });
  }
}
