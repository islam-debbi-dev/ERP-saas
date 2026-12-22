import 'dart:io' show IOException;

import 'package:dio/dio.dart';

/// Why a request failed. [server] means an HTTP answer came back; the other
/// kinds never reached the API or never came back. [network] is a connection
/// cut or refused under the request (socket, TLS, connection closed).
enum ApiErrorKind { server, offline, network, timeout, cancelled, unknown }

/// A failed API call, mirroring the API's error body `{ code, message, details? }`
/// (`packages/shared/src/errors.ts`). There is no envelope: the body is the
/// error itself.
///
/// For a [ApiErrorKind.server] error [code] is the API's `ErrorCode` (e.g.
/// `CREDIT_LIMIT_EXCEEDED`); for local failures it is the kind's name.
/// Screens show it through `apiErrorText` (translated by code, else the API's
/// [message]); never swallow it on a money action.
class ApiError implements Exception {
  const ApiError({
    required this.kind,
    required this.code,
    this.message = '',
    this.details,
    this.statusCode,
    this.apiCode = true,
  });

  final ApiErrorKind kind;
  final String code;

  /// The API's message (in the request's `Accept-Language` when it has one).
  final String message;

  /// The API's `details` (an object or a list, shape depends on the code).
  final Object? details;
  final int? statusCode;

  /// False when the answer had no API body `{ code }` (a proxy or platform
  /// page): the API itself may never have answered.
  final bool apiCode;

  bool get isOffline =>
      kind == ApiErrorKind.offline ||
      kind == ApiErrorKind.network ||
      kind == ApiErrorKind.timeout;

  /// The API answered with its own `{ code }`. Anything else (network,
  /// timeout, proxy page, a 2xx the app cannot read) leaves the outcome of a
  /// write unknown.
  bool get fromApi => kind == ApiErrorKind.server && apiCode;

  /// Reads one field of [details] when it is an object, e.g. `limit`.
  Object? detail(String key) {
    final d = details;
    return d is Map ? d[key] : null;
  }

  factory ApiError.local(ApiErrorKind kind, [String message = '']) =>
      ApiError(kind: kind, code: kind.name, message: message);

  /// A response the app could not decode (wrong shape, bad JSON).
  factory ApiError.unexpected([String message = 'Unexpected response']) =>
      ApiError.local(ApiErrorKind.unknown, message);

  /// Maps a Dio failure. A response with a body becomes a [ApiErrorKind.server]
  /// error with the API's code; network problems become local kinds.
  factory ApiError.fromDio(DioException e) {
    switch (e.type) {
      case DioExceptionType.connectionTimeout:
      case DioExceptionType.sendTimeout:
      case DioExceptionType.receiveTimeout:
        return ApiError.local(ApiErrorKind.timeout);
      case DioExceptionType.connectionError:
        return ApiError.local(ApiErrorKind.offline);
      case DioExceptionType.cancel:
        return ApiError.local(ApiErrorKind.cancelled);
      case DioExceptionType.badCertificate:
        return ApiError.local(ApiErrorKind.unknown, 'Bad certificate');
      case DioExceptionType.badResponse:
      case DioExceptionType.unknown:
        final response = e.response;
        if (response != null) return ApiError.fromResponse(response);
        // SocketException, HttpException ("Connection closed before full
        // header"), HandshakeException: the connection failed under us.
        if (e.error is IOException) {
          return ApiError.local(ApiErrorKind.network, e.message ?? '');
        }
        return ApiError.local(ApiErrorKind.unknown, e.message ?? '');
    }
  }

  /// Decodes a non-2xx response body `{ code, message, details? }`.
  factory ApiError.fromResponse(Response<dynamic> response) {
    final body = response.data;
    final status = response.statusCode;
    if (body is Map && body['code'] is String) {
      return ApiError(
        kind: ApiErrorKind.server,
        code: body['code'] as String,
        message: body['message']?.toString() ?? '',
        details: body['details'],
        statusCode: status,
      );
    }
    // A proxy or platform error page (502 from Vercel...): no API code.
    return ApiError(
      kind: ApiErrorKind.server,
      code: status != null && status >= 500 ? 'INTERNAL_ERROR' : 'UNKNOWN',
      message: body is String ? body : '',
      statusCode: status,
      apiCode: false,
    );
  }

  @override
  String toString() => 'ApiError($code, $statusCode): $message';
}
