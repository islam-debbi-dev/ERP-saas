import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:orvynt_starter/core/network/api_client.dart';

typedef Json = Map<String, dynamic>;

/// How the next requests end.
enum Net {
  up,

  /// No connection: nothing leaves the phone.
  down,

  /// The API saves the operation, but its answer is lost.
  answerLost,

  /// The API answers when the test calls [FakeOfflineApi.answerNow].
  slow,
}

/// The API's side of the offline contract, in memory: one document per `ref`, the same
/// ref with other contents refused, refusals that `X-Offline-Issued` turns into a yes.
class FakeOfflineApi implements HttpClientAdapter {
  Net net = Net.up;
  Completer<void> _held = Completer<void>();

  /// Lets the requests held by [Net.slow] go on, and the next ones pass.
  void answerNow() {
    net = Net.up;
    _held.complete();
    _held = Completer<void>();
  }

  /// Refuses a request that was not issued with this code (stock, price...).
  String? refuseUnissued;

  /// Refuses everything with this code (access removed...).
  String? refuseAll;
  int refuseStatus = 422;

  /// Recorded documents by ref.
  final Map<String, Json> documents = {};
  final Map<String, String> _bodies = {};
  final List<({String path, Json body, bool issued, String key})> requests = [];
  final List<Json> rejected = [];
  int _numbers = 0;

  ApiClient get client => ApiClient(
    dio: Dio(BaseOptions(baseUrl: 'http://api.test'))..httpClientAdapter = this,
  );

  List<Json> of(String path) => [
    for (final d in documents.values)
      if (d['path'] == path) d,
  ];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final mode = net;
    if (mode == Net.down) {
      throw DioException(
        requestOptions: options,
        type: DioExceptionType.connectionError,
      );
    }
    final body = jsonDecode(jsonEncode(options.data)) as Json;
    final issued = options.headers['X-Offline-Issued'] == '1';
    if (options.path == '/offline-operations/rejected') {
      rejected.add(body);
      return _json(201, {'id': 'r${rejected.length}'});
    }
    requests.add((
      path: options.path,
      body: body,
      issued: issued,
      key: options.headers['Idempotency-Key'] as String,
    ));
    if (mode == Net.slow) await _held.future;
    final reply = _handle(options.path, body, issued);
    if (mode == Net.answerLost) {
      throw DioException(
        requestOptions: options,
        type: DioExceptionType.receiveTimeout,
      );
    }
    return reply;
  }

  ResponseBody _handle(String path, Json body, bool issued) {
    final ref = (body['offline'] as Json)['ref'] as String;
    final known = documents[ref];
    if (known != null) {
      return _bodies[ref] == jsonEncode(body)
          ? _json(201, known['answer'] as Json)
          : _json(409, {'code': 'OFFLINE_REF_REUSED', 'message': ''});
    }
    final code = refuseAll ?? (issued ? null : refuseUnissued);
    if (code != null) {
      return _json(refuseStatus, {'code': code, 'message': 'no'});
    }
    final n = ++_numbers;
    final answer = switch (path) {
      '/sales/quick' => {
        'sale': {
          'id': 'sale-$n',
          'type': 'BL',
          'number': 'BL-2026-${'$n'.padLeft(6, '0')}',
          'status': 'VALIDATED',
          'documentDate': '2026-12-22',
          'totalHt': '100.00',
          'totalTva': '19.00',
          'totalTtc': '119.00',
          'timbre': '0.00',
          'paidAmount': '0.00',
          'lines': <Object>[],
        },
        'warnings': <Object>[],
        'change': '0.00',
        'geoCheck': null,
      },
      '/payments' => {
        'id': 'pay-$n',
        'number': 'VER-2026-${'$n'.padLeft(6, '0')}',
        'amount': body['amount'],
        'mode': 'ESPECES',
        'status': 'RECEIVED',
        'receivedAt': '2026-12-22T10:00:00.000Z',
      },
      _ => {'id': 'visit-$n', 'outcome': body['outcome']},
    };
    documents[ref] = {'path': path, 'body': body, 'answer': answer};
    _bodies[ref] = jsonEncode(body);
    return _json(201, answer);
  }

  static ResponseBody _json(int status, Json body) => ResponseBody.fromString(
    jsonEncode(body),
    status,
    headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    },
  );

  @override
  void close({bool force = false}) {}
}
