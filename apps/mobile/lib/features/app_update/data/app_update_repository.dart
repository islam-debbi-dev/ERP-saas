import '../../../core/network/api_client.dart';
import '../../../core/network/api_result.dart';
import 'app_update_info.dart';

class AppUpdateRepository {
  AppUpdateRepository(this._api);

  final ApiClient _api;

  /// A public route: it answers signed in or not.
  Future<ApiResult<AppUpdateInfo>> fetch() => _api.get(
    '/mobile/app-version',
    decode: (json) => AppUpdateInfo.fromJson(json.asMap),
  );
}
