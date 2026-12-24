import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

import '../service/dio_generate.dart';
import 'api_error.dart';
import 'api_result.dart';
import 'idempotency_key.dart';
import '../offline/local_answers.dart';

/// Decodes the JSON body of a successful response (an object, a list or a
/// scalar, depending on the endpoint).
typedef Decode<T> = T Function(Object? json);

/// Thin typed HTTP client shared by every repository.
///
/// The ERP API answers the DTO itself (no `{ data }` envelope) and errors as
/// `{ code, message, details? }`. Every call returns an [ApiResult]; failures
/// are [ApiError]s. Money / stock POSTs pass the form's [IdempotencyKey].
class ApiClient {
  ApiClient({Dio? dio}) : _dio = dio ?? DioGenerate.getDio();

  final Dio _dio;

  Dio get dio => _dio;

  /// The phone's own answers when the connection does not (phase 47); null = off.
  LocalAnswers? local;

  Future<ApiResult<T>> _read<T>(
    String method,
    String path,
    Map<String, dynamic>? query,
    Object? body,
    Future<Response<Object?>> Function() call,
    Decode<T>? decode, {
    bool mayDownload = true,
  }) async {
    final local = this.local;
    if (local == null || !local.covers(method, path)) {
      return _send(call, decode);
    }
    final answer = await local.through(
      path,
      _clean(query) ?? const {},
      body,
      () => _send(call, (json) => json),
      mayDownload: mayDownload,
    );
    return switch (answer) {
      Failure(:final error) => ApiResult.failure(error),
      Success(:final data) => _decoded(data, decode),
    };
  }

  /// A versioned dataset; null when [version] is still the API's (304).
  Future<ApiResult<Map<String, dynamic>?>> getIfChanged(
    String path, {
    Map<String, dynamic>? query,
    String? version,
  }) => _send(
    () => _dio.get<Object?>(
      path,
      queryParameters: _clean(query),
      options: Options(
        headers: {if (version != null) 'If-None-Match': '"$version"'},
        validateStatus: (s) => s != null && (s == 304 || s >= 200 && s < 300),
      ),
    ),
    (json) => json is Map<String, dynamic> ? json : null,
    notModified: true,
  );

  /// A GET whose screen can do without it: see [LocalAnswers.optional].
  Future<ApiResult<T>> getOptional<T>(
    String path, {
    Map<String, dynamic>? query,
    Decode<T>? decode,
  }) {
    Future<ApiResult<T>> online() => get(path, query: query, decode: decode);
    return local?.optional(online) ?? online();
  }

  /// [mayDownload]: see [LocalAnswers.through].
  Future<ApiResult<T>> get<T>(
    String path, {
    Map<String, dynamic>? query,
    Decode<T>? decode,
    CancelToken? cancelToken,
    bool mayDownload = true,
  }) => _read(
    'GET',
    path,
    query,
    null,
    () => _dio.get<Object?>(
      path,
      queryParameters: _clean(query),
      cancelToken: cancelToken,
    ),
    decode,
    mayDownload: mayDownload,
  );

  /// A binary body (a PDF). Errors still come back as JSON `{ code, ... }`.
  Future<ApiResult<Uint8List>> getBytes(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    try {
      final response = await _dio.get<List<int>>(
        path,
        queryParameters: _clean(query),
        options: Options(responseType: ResponseType.bytes),
      );
      final status = response.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        return ApiResult.failure(ApiError.fromResponse(_decodeError(response)));
      }
      return ApiResult.success(Uint8List.fromList(response.data ?? const []));
    } on DioException catch (e) {
      final r = e.response;
      if (r != null && r.data is List<int>) {
        return ApiResult.failure(ApiError.fromResponse(_decodeError(r)));
      }
      return ApiResult.failure(ApiError.fromDio(e));
    }
  }

  /// An error answered to a bytes request: its JSON body arrives as bytes.
  static Response<Object?> _decodeError(Response<dynamic> r) {
    Object? body = r.data;
    if (body is List<int>) {
      try {
        body = jsonDecode(utf8.decode(body));
      } catch (_) {
        body = null;
      }
    }
    return Response<Object?>(
      requestOptions: r.requestOptions,
      statusCode: r.statusCode,
      data: body,
    );
  }

  Future<ApiResult<T>> post<T>(
    String path, {
    Object? data,
    Map<String, dynamic>? query,
    Decode<T>? decode,
    IdempotencyKey? idempotencyKey,
    Map<String, String>? headers,
    CancelToken? cancelToken,
  }) => _read(
    'POST',
    path,
    query,
    data,
    () => _dio.post<Object?>(
      path,
      data: data,
      queryParameters: _clean(query),
      options: idempotencyKey == null && headers == null
          ? null
          : Options(headers: {...?idempotencyKey?.headers, ...?headers}),
      cancelToken: cancelToken,
    ),
    decode,
  );

  Future<ApiResult<T>> put<T>(
    String path, {
    Object? data,
    Map<String, dynamic>? query,
    Decode<T>? decode,
    IdempotencyKey? idempotencyKey,
  }) => _send(
    () => _dio.put<Object?>(
      path,
      data: data,
      queryParameters: _clean(query),
      options: idempotencyKey?.options,
    ),
    decode,
  );

  Future<ApiResult<T>> patch<T>(
    String path, {
    Object? data,
    Decode<T>? decode,
  }) => _send(() => _dio.patch<Object?>(path, data: data), decode);

  Future<ApiResult<T>> delete<T>(String path, {Decode<T>? decode}) =>
      _send(() => _dio.delete<Object?>(path), decode);

  Future<ApiResult<T>> _send<T>(
    Future<Response<Object?>> Function() call,
    Decode<T>? decode, {
    bool notModified = false,
  }) async {
    final Response<Object?> response;
    try {
      response = await call();
    } on DioException catch (e) {
      return ApiResult.failure(ApiError.fromDio(e));
    }
    final status = response.statusCode ?? 0;
    if (!(notModified && status == 304) && (status < 200 || status >= 300)) {
      return ApiResult.failure(ApiError.fromResponse(response));
    }
    return _decoded(response.data, decode);
  }

  static ApiResult<T> _decoded<T>(Object? data, Decode<T>? decode) {
    if (decode == null) return ApiResult.success(data as T);
    try {
      return ApiResult.success(decode(data));
    } catch (e) {
      // A DTO the app cannot read is a bug to report, not a silent null.
      return ApiResult.failure(ApiError.unexpected('Cannot read response: $e'));
    }
  }

  /// Drops null query values, so `?cursor=` is not sent when there is none.
  static Map<String, dynamic>? _clean(Map<String, dynamic>? query) {
    if (query == null) return null;
    return {
      for (final e in query.entries)
        if (e.value != null) e.key: e.value,
    };
  }
}

/// Decoder helpers for repositories.
extension DecodeJson on Object? {
  Map<String, dynamic> get asMap => this! as Map<String, dynamic>;
  List<Object?> get asList => this! as List<Object?>;
}
