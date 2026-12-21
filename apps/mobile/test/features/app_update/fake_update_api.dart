import 'package:dio/dio.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/features/app_update/data/app_update_repository.dart';

import '../../helpers/fake_adapter.dart';

const apkUrl = 'https://app.debvora.com/downloads/debvora-latest.apk';

Map<String, Object?> answer({
  String? latest = '1.2.0',
  String? min,
  String? url = apkUrl,
  String? notes,
}) => {'latest': latest, 'minSupported': min, 'apkUrl': url, 'notes': notes};

/// The real repository over a scripted API.
class FakeUpdateApi {
  FakeUpdateApi([Map<String, Object?>? body])
    : reply = FakeReply(200, body ?? answer()) {
    adapter = FakeAdapter((_) => reply);
    final dio = Dio(BaseOptions(baseUrl: 'http://api.test'))
      ..httpClientAdapter = adapter;
    repository = AppUpdateRepository(ApiClient(dio: dio));
  }

  FakeReply reply;
  late final FakeAdapter adapter;
  late final AppUpdateRepository repository;

  int get calls => adapter.sent.length;
}
