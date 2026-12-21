import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/features/app_update/data/app_update_info.dart';
import 'package:orvynt_starter/features/app_update/data/app_update_store.dart';
import 'package:orvynt_starter/features/app_update/logic/app_update_cubit.dart';
import 'package:orvynt_starter/features/app_update/logic/app_update_state.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/fake_adapter.dart';
import 'fake_update_api.dart';

class _BrokenStore extends AppUpdateStore {
  @override
  Future<DateTime?> lastAttempt() async => throw StateError('no prefs');
}

void main() {
  late DateTime now;
  late FakeUpdateApi api;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    now = DateTime(2026, 12, 21, 8);
    api = FakeUpdateApi();
  });

  /// A new one stands for a new launch of the app.
  AppUpdateCubit cubit({String version = '1.1.0', AppUpdateStore? store}) =>
      AppUpdateCubit(
        api.repository,
        store ?? AppUpdateStore(),
        currentVersion: version,
        clock: () => now,
      );

  void later(Duration d) => now = now.add(d);

  test('optional when a newer version exists', () async {
    final c = cubit();
    await c.check();
    expect(c.state, isA<AppUpdateOptional>());
    expect(api.adapter.sent.single.path, '/mobile/app-version');
  });

  test('none when the app is up to date or ahead', () async {
    for (final version in ['1.2.0', '1.10.0']) {
      SharedPreferences.setMockInitialValues({});
      final c = cubit(version: version);
      await c.check();
      expect(c.state, const AppUpdateNone(), reason: version);
    }
  });

  test('required wins below the minimum', () async {
    api.reply = FakeReply(200, answer(min: '1.2.0'));
    final c = cubit();
    await c.check();
    expect(c.state, isA<AppUpdateRequired>());
  });

  test('an iPhone never asks: the update is an APK', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    api.reply = FakeReply(200, answer(min: '1.2.0'));
    final c = cubit();
    await c.check();
    expect(c.state, const AppUpdateNone());
    expect(api.adapter.sent, isEmpty);
  });

  test('none without a latest version or an https URL', () async {
    for (final body in [
      answer(latest: null, min: '2.0.0'),
      answer(url: null, min: '2.0.0'),
      answer(url: 'http://app.debvora.com/a.apk', min: '2.0.0'),
      answer(url: 'not a url', min: '2.0.0'),
    ]) {
      SharedPreferences.setMockInitialValues({});
      api.reply = FakeReply(200, body);
      final c = cubit();
      await c.check();
      expect(c.state, const AppUpdateNone(), reason: '$body');
    }
  });

  test('a failure, a timeout or an unreadable answer is none', () async {
    for (final reply in [
      const FakeReply.fail(DioExceptionType.connectionTimeout),
      const FakeReply.fail(DioExceptionType.connectionError),
      const FakeReply(500, {'code': 'INTERNAL', 'message': 'boom'}),
      const FakeReply(404),
      const FakeReply(200, ['not', 'an', 'object']),
      const FakeReply(200, {'latest': 12}),
    ]) {
      SharedPreferences.setMockInitialValues({});
      api.reply = reply;
      final c = cubit();
      await c.check();
      expect(c.state, const AppUpdateNone(), reason: '${reply.body}');
    }
  });

  test('a broken store is none and calls nothing', () async {
    final c = cubit(store: _BrokenStore());
    await c.check();
    expect(c.state, const AppUpdateNone());
    expect(api.calls, 0);
  });

  test('a corrupted saved answer is none', () async {
    SharedPreferences.setMockInitialValues({
      'app_update.attempted_at': now.millisecondsSinceEpoch,
      'app_update.answer': '{broken',
    });
    final c = cubit();
    await c.check();
    expect(c.state, const AppUpdateNone());
  });

  test('calls at most once per 6 hours', () async {
    final c = cubit();
    await c.check();
    later(const Duration(hours: 5, minutes: 59));
    await c.check();
    await cubit().check();
    expect(api.calls, 1);
    later(const Duration(minutes: 1));
    await c.check();
    expect(api.calls, 2);
  });

  test('a failed call also counts for the 6 hours', () async {
    api.reply = const FakeReply.fail(DioExceptionType.connectionError);
    await cubit().check();
    api.reply = FakeReply(200, answer());
    later(const Duration(hours: 1));
    final c = cubit();
    await c.check();
    expect(api.calls, 1);
    expect(c.state, const AppUpdateNone());
  });

  test('two checks at once make one call', () async {
    final c = cubit();
    await Future.wait([c.check(), c.check()]);
    expect(api.calls, 1);
  });

  test('a clock moved backwards does not stop the checks', () async {
    final c = cubit();
    await c.check();
    later(const Duration(days: -30));
    await c.check();
    expect(api.calls, 2);
  });

  test('a restart inside the window keeps the required screen', () async {
    api.reply = FakeReply(200, answer(min: '1.2.0'));
    await cubit().check();
    api.reply = const FakeReply.fail(DioExceptionType.connectionError);
    later(const Duration(hours: 1));
    final restarted = cubit();
    await restarted.check();
    expect(restarted.state, isA<AppUpdateRequired>());
    expect(api.calls, 1);
  });

  test('the updated app is not blocked by the saved answer', () async {
    api.reply = FakeReply(200, answer(min: '1.2.0'));
    await cubit().check();
    later(const Duration(hours: 1));
    final updated = cubit(version: '1.2.0');
    await updated.check();
    expect(updated.state, const AppUpdateNone());
  });

  test('a failed call forgets the saved answer and unblocks', () async {
    api.reply = FakeReply(200, answer(min: '1.2.0'));
    final c = cubit();
    await c.check();
    api.reply = const FakeReply.fail(DioExceptionType.receiveTimeout);
    later(const Duration(hours: 7));
    await c.check();
    expect(c.state, const AppUpdateNone());
    expect(await AppUpdateStore().answer(), isNull);
  });

  test('"later" holds for that version, not for the next one', () async {
    final c = cubit();
    await c.check();
    await c.dismiss();
    expect(c.state, const AppUpdateNone());

    later(const Duration(hours: 7));
    final restarted = cubit();
    await restarted.check();
    expect(restarted.state, const AppUpdateNone());

    api.reply = FakeReply(200, answer(latest: '1.3.0'));
    later(const Duration(hours: 7));
    await restarted.check();
    expect(
      restarted.state,
      const AppUpdateOptional(AppUpdateInfo(latest: '1.3.0', apkUrl: apkUrl)),
    );
  });

  test('"later" does not dismiss a required update', () async {
    api.reply = FakeReply(200, answer(min: '1.2.0'));
    final c = cubit();
    await c.check();
    await c.dismiss();
    c.downloadStarted();
    expect(c.state, isA<AppUpdateRequired>());
  });

  test('a started download is quiet until the next launch only', () async {
    final c = cubit();
    await c.check();
    c.downloadStarted();
    await c.check();
    expect(c.state, const AppUpdateNone());

    final restarted = cubit();
    await restarted.check();
    expect(restarted.state, isA<AppUpdateOptional>());
  });
}
