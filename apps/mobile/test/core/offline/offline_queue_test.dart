import 'dart:convert';
import 'dart:io';

import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/network/api_error.dart';
import 'package:orvynt_starter/core/offline/offline_clock.dart';
import 'package:orvynt_starter/core/offline/offline_db.dart';
import 'package:orvynt_starter/core/offline/offline_queue.dart';

import '../../helpers/fake_offline_api.dart';

void main() {
  late Directory dir;
  late FakeOfflineApi api;
  late OfflineQueue queue;
  late DateTime device;

  Future<OfflineQueue> openQueue() async {
    final db = OfflineDb(NativeDatabase(File('${dir.path}/q.sqlite')));
    final q = OfflineQueue(
      db,
      api.client,
      clock: OfflineClock(db, device: () => device),
      answerWait: const Duration(seconds: 1),
      inProgressWait: const Duration(milliseconds: 1),
    );
    await q.open();
    return q;
  }

  /// The process dies: nothing in memory is left, only the file.
  Future<void> killAndReopen() async {
    await queue.close();
    queue = await openQueue();
  }

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('offline_queue_test');
    device = DateTime.utc(2026, 12, 22, 10);
    api = FakeOfflineApi();
    queue = await openQueue();
  });
  tearDown(() async {
    await queue.close();
    await dir.delete(recursive: true);
  });

  OfflineDraft sale({String client = 'c1'}) => OfflineDraft(
    kind: OfflineKind.sale,
    path: '/sales/quick',
    body: {
      'clientId': client,
      'geo': <String, dynamic>{'isMocked': false},
    },
    offline: const {'expectedTtc': '119.00'},
    amount: '119.00',
  );
  OfflineDraft payment() => const OfflineDraft(
    kind: OfflineKind.payment,
    path: '/payments',
    body: {'clientId': 'c1', 'amount': '50.00'},
    amount: '50.00',
  );
  OfflineDraft visit(String? saleId) => OfflineDraft(
    kind: OfflineKind.visit,
    path: '/visits',
    body: {'clientId': 'c1', 'outcome': 'SALE', 'saleId': saleId},
  );
  Future<OfflineOutcome> submit(OfflineDraft d, {ApiError? whyNot}) =>
      queue.submit(OfflineTicket(), () => d, whyNotIssue: (_) async => whyNot);
  Future<OfflineOp> issued(OfflineDraft d) async =>
      (await submit(d) as OfflineIssued).op;
  Future<List<OfflineOp>> all() => queue.db.select(queue.db.offlineOps).get();

  test('with a connection the answer comes back and the row is sent', () async {
    final end = await submit(sale()) as OfflineSent;
    expect(end.op.resultNumber, 'BL-2026-000001');
    expect(end.op.issued, isFalse);
    expect(end.op.ref, matches(RegExp(r'^HL-[A-Z0-9]{4}-000001$')));
    expect(await queue.waiting(), isEmpty);
    final offline = api.requests.single.body['offline'] as Json;
    expect(offline, containsPair('seq', 1));
    expect(offline, containsPair('expectedTtc', '119.00'));
    expect(offline['capturedAt'], '2026-12-22T10:00:00.000Z');
  });

  test('no network: issued at once, then sent with the header, once', () async {
    api.net = Net.down;
    final op = await issued(sale());
    expect(op.issued, isTrue);
    api.net = Net.up;
    await queue.drain(force: true);
    expect(api.requests.single.issued, isTrue);
    expect((await queue.find(op.opId))!.resultNumber, 'BL-2026-000001');
    await queue.drain(force: true);
    expect(api.documents, hasLength(1));
  });

  test(
    'a slow answer: the vendeur has his bon, the late answer closes it',
    () async {
      api.net = Net.slow;
      // The API has not answered: only the wait can end this.
      final op = await issued(sale());
      expect(op.state, OfflineOpState.waiting);
      api.answerNow();
      await queue.drain(force: true);
      expect((await queue.find(op.opId))!.state, OfflineOpState.sent);
      expect(api.requests, hasLength(1));
      expect(api.documents, hasLength(1));
    },
  );

  test(
    'refused while the vendeur already gave the bon: sent again, issued',
    () async {
      api
        ..net = Net.slow
        ..refuseUnissued = 'STOCK_INSUFFICIENT';
      final op = await issued(sale());
      api.answerNow();
      await queue.drain(force: true);
      expect([for (final r in api.requests) r.issued], [false, true]);
      expect((await queue.find(op.opId))!.state, OfflineOpState.sent);
    },
  );

  test(
    'refused in front of the client: forgotten, and its number is reused',
    () async {
      api.refuseUnissued = 'STOCK_INSUFFICIENT';
      final no = await submit(sale()) as OfflineRefused;
      expect(no.error.code, 'STOCK_INSUFFICIENT');
      expect(await all(), isEmpty);
      api.refuseUnissued = null;
      final yes = await submit(sale()) as OfflineSent;
      expect(yes.op.seq, 1);
      expect((await submit(sale()) as OfflineSent).op.seq, 2);
    },
  );

  group('the app is killed', () {
    test('before the send: the operation goes out at the next start', () async {
      api.net = Net.down;
      final op = await issued(sale());
      await killAndReopen();
      api.net = Net.up;
      await queue.drain(force: true);
      expect((await queue.find(op.opId))!.state, OfflineOpState.sent);
      expect(api.documents, hasLength(1));
    });

    test('after the API saved it, before the answer: one document', () async {
      api.net = Net.answerLost;
      final op = await issued(payment());
      expect(api.documents, hasLength(1));
      await killAndReopen();
      api.net = Net.up;
      await queue.drain(force: true);
      final row = (await queue.find(op.opId))!;
      expect(row.state, OfflineOpState.sent);
      expect(row.resultId, 'pay-1');
      expect(api.documents, hasLength(1));
      // The body is the same data to the last character.
      expect({for (final r in api.requests) jsonEncode(r.body)}, hasLength(1));
    });

    test('after the answer: nothing is sent again, numbers go on', () async {
      await submit(sale());
      await killAndReopen();
      await queue.drain(force: true);
      expect(api.requests, hasLength(1));
      expect((await submit(sale()) as OfflineSent).op.seq, 2);
    });

    test(
      'ten sales, two kills: ten documents, no hole, the same phone',
      () async {
        api.net = Net.down;
        final device = queue.deviceId;
        for (var i = 0; i < 10; i++) {
          await issued(sale());
          if (i == 3 || i == 7) await killAndReopen();
        }
        api.net = Net.up;
        await queue.drain(force: true);
        expect(queue.deviceId, device);
        expect(
          [for (final o in await all()) o.seq],
          [for (var i = 1; i <= 10; i++) i],
        );
        expect(api.documents, hasLength(10));
        expect(await queue.unsentCount(), 0);
      },
    );
  });

  test('a visit waits for its sale and gets the real id', () async {
    api.net = Net.down;
    final s = await issued(sale());
    final v = await issued(visit(OfflineQueue.localId(s.opId)));
    expect(v.dependsOn, s.opId);
    api.net = Net.up;
    await queue.drain(force: true);
    expect(api.of('/visits').single['body'], containsPair('saleId', 'sale-1'));
  });

  test('a visit after a sale and a versement waits for both', () async {
    api.net = Net.down;
    final s = await issued(sale());
    final p = await issued(payment());
    await issued(
      OfflineDraft(
        kind: OfflineKind.visit,
        path: '/visits',
        body: {
          'clientId': 'c1',
          'outcome': 'SALE',
          'saleId': OfflineQueue.localId(s.opId),
          'paymentId': OfflineQueue.localId(p.opId),
        },
      ),
    );
    api.net = Net.up;
    await queue.drain(force: true);
    final body = api.of('/visits').single['body'] as Json;
    expect(body['saleId'], 'sale-1');
    expect(body['paymentId'], 'pay-2');
  });

  test('offline, a far position asks for its note before the bon', () async {
    api.net = Net.down;
    final asked = <String>[];
    final end = await queue.submit(
      OfflineTicket(),
      sale,
      whyNotIssue: (op) async =>
          ((jsonDecode(op.body) as Json)['geo'] as Json)['note'] == null
          ? const ApiError(
              kind: ApiErrorKind.server,
              code: OfflineQueue.noteRequired,
            )
          : null,
      askGeoNote: (e) async {
        asked.add(e.code);
        return 'Client au marché';
      },
    );
    expect(end, isA<OfflineIssued>());
    expect(asked, hasLength(1));
    api.net = Net.up;
    await queue.drain(force: true);
    final body = api.of('/sales/quick').single['body'] as Json;
    expect((body['geo'] as Json)['note'], 'Client au marché');
  });

  test('an update of the app keeps a full queue (schema 1 to 3)', () async {
    api.net = Net.down;
    for (var i = 0; i < 5; i++) {
      await issued(sale());
    }
    // All but the retry counter: a round may still be trying.
    Future<List<OfflineOp>> kept() async => [
      for (final op in await all()) op.copyWith(attempts: 0),
    ];
    final before = await kept();
    await queue.close();
    final old = OfflineDb(NativeDatabase(File('${dir.path}/q.sqlite')));
    await old.customStatement('DROP TABLE day_datasets');
    await old.customStatement(
      'ALTER TABLE offline_ops DROP COLUMN server_errors',
    );
    await old.customStatement('PRAGMA user_version = 1');
    await old.close();
    queue = await openQueue();
    expect(await kept(), before);
    expect(await queue.db.select(queue.db.dayDatasets).get(), isEmpty);
    api.net = Net.up;
    await queue.drain(force: true);
    expect(api.documents, hasLength(5));
  });

  test('a refused operation stops only what depends on it', () async {
    api.net = Net.down;
    final s = await issued(sale());
    final v = await issued(visit(OfflineQueue.localId(s.opId)));
    api
      ..net = Net.up
      ..refuseAll = 'NOT_FOUND';
    await queue.drain(force: true);
    expect((await queue.find(s.opId))!.state, OfflineOpState.refused);
    // The office knows, with the contents of the operation, and of its visit.
    expect(api.rejected, hasLength(2));
    expect(api.rejected.first, containsPair('code', 'NOT_FOUND'));
    expect((api.rejected.first['body'] as Json)['clientId'], 'c1');
    expect(api.rejected.last, containsPair('code', OfflineCode.parentRefused));

    api.refuseAll = null;
    final p = await submit(payment());
    expect(p, isA<OfflineSent>());
    await queue.drain(force: true);
    expect((await queue.find(v.opId))!.state, OfflineOpState.refused);

    // Never deleted; sent again once the office fixed it, and the visit follows.
    await queue.release(s.opId);
    expect(await queue.find(s.opId), isNotNull);
    await queue.retryRefused(s.opId);
    expect((await queue.find(v.opId))!.state, OfflineOpState.sent);
    expect(api.rejected, hasLength(2));
  });

  test('a session, rate limit or server problem is not a refusal', () async {
    api.net = Net.down;
    final op = await issued(sale());
    api.net = Net.up;
    for (final (status, code) in [
      (401, 'TOKEN_EXPIRED'),
      (429, 'TOO_MANY_REQUESTS'),
      (503, 'SERVER_BUSY'),
      (500, 'INTERNAL_ERROR'),
    ]) {
      api
        ..refuseAll = code
        ..refuseStatus = status;
      await queue.drain(force: true);
      expect((await queue.find(op.opId))!.state, OfflineOpState.waiting);
    }
    api.refuseAll = null;
    await queue.drain(force: true);
    expect((await queue.find(op.opId))!.state, OfflineOpState.sent);
  });

  test(
    'may not be issued: refused offline, unknown when it may be saved',
    () async {
      const why = ApiError(
        kind: ApiErrorKind.server,
        code: 'STOCK_INSUFFICIENT',
      );
      api.net = Net.down;
      expect(await submit(sale(), whyNot: why), isA<OfflineRefused>());
      expect(await all(), isEmpty);

      api.net = Net.answerLost;
      final ticket = OfflineTicket();
      Future<OfflineOutcome> tap() =>
          queue.submit(ticket, sale, whyNotIssue: (_) async => why);
      expect(await tap(), isA<OfflineUnknown>());
      api.net = Net.up;
      expect(await tap(), isA<OfflineSent>());
      expect(api.documents, hasLength(1));
    },
  );

  test('the note of a far position goes with the same operation', () async {
    api.refuseUnissued = 'GEO_NOTE_REQUIRED';
    final end = await queue.submit(
      OfflineTicket(),
      sale,
      askGeoNote: (_) async {
        api.refuseUnissued = null;
        return 'Client au marché';
      },
    );
    expect(end, isA<OfflineSent>());
    expect(api.requests, hasLength(2));
    expect(api.requests.last.key, api.requests.first.key);
    expect((api.requests.last.body['geo'] as Json)['note'], 'Client au marché');
  });

  test('20 hours unsent: no new sale, versements and visits go on', () async {
    api.net = Net.down;
    await issued(sale());
    device = device.add(const Duration(hours: 19, minutes: 59));
    await issued(sale());
    device = device.add(const Duration(minutes: 2));
    final no = await submit(sale()) as OfflineRefused;
    expect(no.error.code, OfflineCode.tooOld);
    await issued(payment());
    await issued(visit(null));
    api.net = Net.up;
    expect(await submit(sale()), isA<OfflineSent>());
  });

  test(
    'the clock: the server time is used, a clock put back is refused',
    () async {
      await queue.clock.contact(device.add(const Duration(hours: 2)));
      api.net = Net.down;
      final op = await issued(sale());
      expect(
        op.capturedAtMs,
        device.add(const Duration(hours: 2)).millisecondsSinceEpoch,
      );
      device = device.subtract(const Duration(hours: 1));
      final no = await submit(sale()) as OfflineRefused;
      expect(no.error.code, OfflineCode.clockBack);
      // Kept across a restart; a contact with the server settles it.
      await killAndReopen();
      expect(queue.clock.wentBack, isTrue);
      await queue.clock.contact(DateTime.utc(2026, 12, 22, 12));
      expect(queue.clock.wentBack, isFalse);
    },
  );

  test('nothing answers for long: still a try every minute', () async {
    api.net = Net.down;
    final op = await issued(sale());
    for (var i = 0; i < 6; i++) {
      device = device.add(const Duration(minutes: 1));
      await queue.drain();
    }
    // The server is back, the phone's own link never moved.
    api.net = Net.up;
    device = device.add(const Duration(minutes: 1));
    await queue.drain();
    expect((await queue.find(op.opId))!.state, OfflineOpState.sent);
  });

  test('a busy API gets longer pauses', () async {
    api.net = Net.down;
    final op = await issued(sale());
    api
      ..net = Net.up
      ..failRef[op.ref] = (503, 'SERVER_BUSY');
    device = device.add(const Duration(minutes: 1));
    await queue.drain();
    device = device.add(const Duration(minutes: 1));
    await queue.drain();
    api.failRef.clear();
    device = device.add(const Duration(minutes: 1));
    await queue.drain();
    expect((await queue.find(op.opId))!.state, OfflineOpState.waiting);
    device = device.add(const Duration(minutes: 1));
    await queue.drain();
    expect((await queue.find(op.opId))!.state, OfflineOpState.sent);
  });

  test(
    'automatic tries slow down, "Envoyer maintenant" does not wait',
    () async {
      api.net = Net.down;
      final op = await issued(sale());
      await queue.drain(force: true);
      api.net = Net.up;
      await queue.drain();
      expect((await queue.find(op.opId))!.state, OfflineOpState.waiting);
      device = device.add(const Duration(minutes: 1));
      await queue.drain();
      expect((await queue.find(op.opId))!.state, OfflineOpState.sent);
    },
  );

  group('the API answers 500 to one operation', () {
    test('the others go on, once each; it waits, then goes too', () async {
      api.net = Net.down;
      final bad = await issued(sale());
      final others = [await issued(sale()), await issued(payment())];
      api
        ..net = Net.up
        ..failRef[bad.ref] = (500, 'INTERNAL_ERROR');
      for (var i = 0; i < 3; i++) {
        await queue.drain(force: true);
      }
      expect((await queue.find(bad.opId))!.state, OfflineOpState.waiting);
      for (final o in others) {
        expect((await queue.find(o.opId))!.state, OfflineOpState.sent);
        expect([
          for (final r in api.requests)
            if ((r.body['offline'] as Json)['ref'] == o.ref) r,
        ], hasLength(1));
      }
      expect(api.documents, hasLength(2));

      api.failRef.clear();
      await queue.drain(force: true);
      expect((await queue.find(bad.opId))!.state, OfflineOpState.sent);
      expect(api.documents, hasLength(3));
    });

    test('after several tries it is shown, and blocks no new sale', () async {
      api.net = Net.down;
      final bad = await issued(sale());
      api
        ..net = Net.up
        ..failRef[bad.ref] = (500, 'INTERNAL_ERROR');
      Future<bool> problem() async =>
          OfflineQueue.hasProblem((await queue.find(bad.opId))!);
      while ((await queue.find(bad.opId))!.serverErrors <
          OfflineQueue.problemTries - 1) {
        await queue.drain(force: true);
      }
      expect(await problem(), isFalse);
      device = device.add(const Duration(hours: 21));
      expect(await queue.tooOldUnsent(), isTrue);
      await queue.drain(force: true);
      expect(await problem(), isTrue);
      expect(await submit(sale()), isA<OfflineSent>());
      // Only this phone has it: never deleted, no logout.
      expect(await queue.unsentCount(), 1);
    });

    test('a busy or unreachable server still stops the round', () async {
      api.net = Net.down;
      final first = await issued(sale());
      await issued(sale());
      api.net = Net.up;
      for (final (status, code) in [
        (503, 'SERVER_BUSY'),
        (503, 'DB_UNAVAILABLE'),
        (429, 'TOO_MANY_REQUESTS'),
        (401, 'TOKEN_EXPIRED'),
      ]) {
        api.failRef[first.ref] = (status, code);
        await queue.drain(force: true);
        expect(api.documents, isEmpty, reason: code);
      }
    });
  });

  group('a 403 about the account', () {
    test('a password to change: all wait, then go without a tap', () async {
      api.net = Net.down;
      await issued(sale());
      await issued(sale());
      api
        ..net = Net.up
        ..refuseAll = 'PASSWORD_CHANGE_REQUIRED'
        ..refuseStatus = 403;
      await queue.drain(force: true);
      expect(await queue.waiting(), hasLength(2));
      // The round stops at the first one.
      expect({for (final r in api.requests) r.key}, hasLength(1));
      expect(api.rejected, isEmpty);
      api.refuseAll = null;
      await queue.drain(force: true);
      expect(await queue.waiting(), isEmpty);
      expect(api.documents, hasLength(2));
    });

    test('a report stopped by the password goes after it', () async {
      api.net = Net.down;
      await issued(sale());
      api
        ..net = Net.up
        ..refuseAll = 'NOT_FOUND'
        ..failReports = (403, 'PASSWORD_CHANGE_REQUIRED');
      await queue.drain(force: true);
      expect(await queue.unsentCount(), 1);
      api.failReports = null;
      await queue.drain(force: true);
      expect(api.rejected, hasLength(1));
      expect(await queue.unsentCount(), 0);
    });
  });

  group('a visit after a refused sale', () {
    test('is reported, frees the logout, and follows a "Renvoyer"', () async {
      api.net = Net.down;
      final s = await issued(sale());
      final v = await issued(visit(OfflineQueue.localId(s.opId)));
      api
        ..net = Net.up
        ..failRef[s.ref] = (422, 'NOT_FOUND');
      await queue.drain(force: true);
      expect((await queue.find(v.opId))!.state, OfflineOpState.refused);
      expect([for (final r in api.rejected) r['ref']], [s.ref, v.ref]);
      expect(await queue.unsentCount(), 0);

      // Alone it cannot go; the office is not told twice.
      await queue.retryRefused(v.opId);
      expect((await queue.find(v.opId))!.state, OfflineOpState.refused);
      expect(api.of('/visits'), isEmpty);
      expect(api.rejected, hasLength(2));
      expect(await queue.unsentCount(), 0);

      api.failRef.clear();
      await queue.retryRefused(s.opId);
      final saleId = (await queue.find(s.opId))!.resultId;
      expect(saleId, isNotNull);
      expect((await queue.find(v.opId))!.state, OfflineOpState.sent);
      final body = api.of('/visits').single['body'] as Json;
      expect(body['saleId'], saleId);
    });

    test(
      'made after the refusal: recorded on the phone all the same',
      () async {
        api.net = Net.down;
        final s = await issued(sale());
        api
          ..net = Net.up
          ..failRef[s.ref] = (422, 'NOT_FOUND');
        await queue.drain(force: true);
        final v = await issued(visit(OfflineQueue.localId(s.opId)));
        await queue.drain(force: true);
        expect((await queue.find(v.opId))!.state, OfflineOpState.refused);
        expect(await queue.unsentCount(), 0);
      },
    );
  });
}
