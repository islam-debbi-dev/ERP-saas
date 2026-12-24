import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:drift/native.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/helpers/connectivity_services.dart';
import 'package:orvynt_starter/core/models/auth_user.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/network/api_error.dart';
import 'package:orvynt_starter/core/network/api_result.dart';
import 'package:orvynt_starter/core/offline/offline_db.dart';
import 'package:orvynt_starter/core/offline/offline_queue.dart';
import 'package:orvynt_starter/core/offline/offline_service.dart';
import 'package:orvynt_starter/core/session/session_cubit.dart';
import 'package:orvynt_starter/core/session/user_cache.dart';
import 'package:orvynt_starter/features/auth/data/repo/auth_repository.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/day_fixture.dart';
import '../../helpers/eventually.dart';
import '../../helpers/fake_offline_api.dart';

/// The offline API, where the POSTs alone can fail and a download can wait.
class _Api extends FakeOfflineApi {
  bool postsDown = false;
  Completer<void>? hold;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    if (postsDown && options.method == 'POST') {
      throw DioException(
        requestOptions: options,
        type: DioExceptionType.connectionError,
      );
    }
    if (options.path == '/sync/settings') await hold?.future;
    return super.fetch(options, requestStream, cancelFuture);
  }
}

class _Auth extends AuthRepository {
  _Auth() : super(ApiClient(dio: Dio()));
  ApiResult<AuthUser> answer = Failure(ApiError.local(ApiErrorKind.offline));
  int reads = 0;

  @override
  Future<bool> hasStoredSession() async => true;

  @override
  Future<ApiResult<AuthUser>> me() async {
    reads++;
    return answer;
  }
}

class _Cache implements UserCache {
  AuthUser? value;
  @override
  Future<AuthUser?> read() async => value;
  @override
  Future<void> write(AuthUser user) async => value = user;
  @override
  Future<void> clear() async => value = null;
}

AuthUser _user({bool on = true, List<String> permissions = const []}) =>
    AuthUser(
      id: 'a',
      fullName: 'a',
      role: Role.seller,
      tenantId: 't1',
      tenantName: 'Grossiste Demo',
      edition: 'DISTRIBUTION',
      features: const [Feature.mobileApp, Feature.warehouses],
      permissions: permissions,
      offlineModeEnabled: on,
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Directory dir;
  late _Api api;
  late _Auth auth;
  late _Cache cache;
  late SessionCubit session;
  late OfflineService service;
  late ConnectivityService link;
  var now = DateTime(2026, 12, 20, 8);

  Future<void> settle() =>
      Future<void>.delayed(const Duration(milliseconds: 150));

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    now = DateTime(2026, 12, 20, 8);
    dir = await Directory.systemTemp.createTemp('day_as_of_test');
    api = _Api()..sync = dayFixture(DateTime.now().toUtc());
    auth = _Auth();
    cache = _Cache();
    session = SessionCubit(auth, cache: cache, now: () => now);
    service = OfflineService(
      session,
      api.client,
      link = ConnectivityService(),
      openDb: (u) => OfflineDb(NativeDatabase(File('${dir.path}/${u.id}.db'))),
    )..start();
    getIt.registerSingleton<OfflineService>(service);
  });
  tearDown(() async {
    await service.dispose();
    await getIt.reset(dispose: false);
    await dir.delete(recursive: true);
  });

  Future<void> start([bool on = true]) async {
    cache.value = _user(on: on);
    await session.restore();
    await settle();
    // The first database of the run can take longer to open.
    for (
      var i = 0;
      on && OfflineService.day()?.current == null && i < 50;
      i++
    ) {
      await settle();
    }
  }

  int downloads() => api.syncReads.where((n) => n == 'day').length;

  Future<void> pay() => service.queue.value!.submit(
    OfflineTicket(),
    () => const OfflineDraft(
      kind: OfflineKind.payment,
      path: '/payments',
      body: {'clientId': 'c1', 'amount': '50.00'},
    ),
  );

  Future<List<String>> ops() async {
    final db = service.queue.value!.db;
    return [
      for (final o in await db.select(db.offlineOps).get())
        '${o.opId} ${o.body} ${o.idempotencyKey} ${o.ref} ${o.state}',
    ];
  }

  Future<DateTime> later() async {
    await Future<void>.delayed(const Duration(milliseconds: 20));
    return DateTime.now().toUtc();
  }

  test('a cold start downloads the day by itself', () async {
    await OfflineService.dayAsOf(DateTime.now());
    expect(downloads(), 0, reason: 'no queue yet');
    await start();
    expect(downloads(), 1);
  });

  test('an older day is read once; a newer one is left', () async {
    await start();
    await OfflineService.dayAsOf(await later());
    expect(downloads(), 2);
    await OfflineService.dayAsOf(DateTime.utc(2020));
    expect(downloads(), 2);
  });

  test('a download already running is followed by one more only', () async {
    await start();
    final hold = api.hold = Completer<void>();
    final running = OfflineService.prepareDay();
    final moment = await later();
    final asked = OfflineService.dayAsOf(moment);
    api.hold = null;
    hold.complete();
    await Future.wait([running, asked]);
    expect(downloads(), 3);
  });

  test('mode off: nothing', () async {
    await start(false);
    await OfflineService.dayAsOf(await later());
    expect(api.syncReads, isEmpty);
  });

  test('an unsent operation stays as it was', () async {
    await start();
    api.postsDown = true;
    await pay();
    await service.queue.value!.drain(force: true);
    final before = await ops();
    await OfflineService.dayAsOf(await later());
    expect(downloads(), 2);
    expect(await ops(), before);
    expect(before, hasLength(1));
  });

  test('what waits is sent first, then the day is read', () async {
    await start();
    api.postsDown = true;
    await pay();
    await service.queue.value!.drain(force: true);
    api.postsDown = false;
    final sentAtRead = <int>[];
    api.onSync = (_) => sentAtRead.add(api.documents.length);
    await OfflineService.dayAsOf(await later());
    expect(sentAtRead, everyElement(1));
    expect(sentAtRead, isNotEmpty);
  });

  group('rights are read again', () {
    ApiResult<AuthUser> granted() =>
        ApiResult.success(_user(permissions: [Permission.loadRequest]));
    bool may() => session.state.user!.can(Permission.loadRequest);

    test('the connection returns after a start without it', () async {
      await start();
      api.postsDown = true;
      await pay();
      final before = await ops();
      expect(may(), isFalse);

      auth.answer = granted();
      link.isOffline.value = true;
      link.isOffline.value = false;
      await eventually(may);
      expect(may(), isTrue);
      expect((await ops()).single, startsWith(before.single.split(' ').first));
      expect(await service.queue.value!.unsentCount(), 1);
    });

    test('an online start with an old cached user', () async {
      auth.answer = granted();
      await start();
      await eventually(may);
      expect(may(), isTrue);
    });

    test('back in front: one read in 5 minutes', () async {
      await start();
      auth.answer = granted();
      final reads = auth.reads;
      service.didChangeAppLifecycleState(AppLifecycleState.resumed);
      await settle();
      service.didChangeAppLifecycleState(AppLifecycleState.resumed);
      await settle();
      await eventually(may);
      expect(auth.reads, reads + 1);
      expect(may(), isTrue);
      now = now.add(const Duration(minutes: 6));
      service.didChangeAppLifecycleState(AppLifecycleState.resumed);
      await settle();
      await eventually(() => auth.reads == reads + 2);
      expect(auth.reads, reads + 2);
    });

    test('a failed read keeps the user signed in', () async {
      await start();
      service.didChangeAppLifecycleState(AppLifecycleState.resumed);
      await settle();
      expect(session.state.isSignedIn, isTrue);
      expect(may(), isFalse);
      expect(cache.value, isNotNull);
    });
  });
}
