import 'package:flutter/material.dart';

import '../../../../core/config/app_version.dart';
import '../../../../core/di/dependency_injection.dart';
import '../../../../core/localization/tr.dart';
import '../../../../core/network/api_client.dart';
import '../../../../core/network/api_result.dart';

/// Asks the API for its version (`GET /health`, public). Null when the server
/// cannot be reached or answers without one.
Future<String?> loadServerVersion() async {
  if (!getIt.isRegistered<ApiClient>()) return null;
  final result = await getIt<ApiClient>().get<String?>(
    '/health',
    decode: (json) => json is Map ? json['version'] as String? : null,
  );
  return switch (result) {
    Success(:final data) => data,
    Failure() => null,
  };
}

/// "Version de l'application" and "Version du serveur", at the foot of the
/// profile screen. An unreachable server shows "inconnue".
class VersionRows extends StatefulWidget {
  const VersionRows({super.key, this.load = loadServerVersion});

  final Future<String?> Function() load;

  @override
  State<VersionRows> createState() => _VersionRowsState();
}

class _VersionRowsState extends State<VersionRows> {
  late final Future<String?> _server = widget.load().catchError((_) => null);

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme.bodySmall;
    return Padding(
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: 20,
        vertical: 12,
      ),
      child: FutureBuilder<String?>(
        future: _server,
        builder: (context, snapshot) {
          final done = snapshot.connectionState == ConnectionState.done;
          final server = snapshot.data;
          final shown = !done
              ? '…'
              : (server == null || server.isEmpty)
              ? context.tr('account.version_unknown')
              : server;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                context.tr(
                  'account.app_version',
                  args: {'version': appVersion},
                ),
                style: style,
              ),
              const SizedBox(height: 4),
              Text(
                context.tr('account.server_version', args: {'version': shown}),
                style: style,
              ),
            ],
          );
        },
      ),
    );
  }
}
