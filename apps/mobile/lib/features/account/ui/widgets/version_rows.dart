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
/// profile screen.
class VersionRows extends StatelessWidget {
  const VersionRows({super.key, this.load = loadServerVersion});

  final Future<String?> Function() load;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: 20,
        vertical: 12,
      ),
      child: VersionLines(
        load: load,
        style: Theme.of(context).textTheme.bodySmall,
      ),
    );
  }
}

/// The two version lines, shared with the login screen. An unreachable server
/// shows "inconnue".
class VersionLines extends StatefulWidget {
  const VersionLines({
    super.key,
    this.load = loadServerVersion,
    this.style,
    this.centered = false,
  });

  final Future<String?> Function() load;
  final TextStyle? style;
  final bool centered;

  @override
  State<VersionLines> createState() => _VersionLinesState();
}

class _VersionLinesState extends State<VersionLines> {
  late final Future<String?> _server = widget.load().catchError((_) => null);

  @override
  Widget build(BuildContext context) {
    final align = widget.centered ? TextAlign.center : TextAlign.start;
    return FutureBuilder<String?>(
      future: _server,
      builder: (context, snapshot) {
        final done = snapshot.connectionState == ConnectionState.done;
        final server = snapshot.data;
        final shown = !done
            ? '…'
            : (server == null || server.isEmpty)
            ? context.tr('account.version_unknown')
            // Isolated left to right: Arabic would reorder "date-commit".
            : '\u2066$server\u2069';
        return Column(
          crossAxisAlignment: widget.centered
              ? CrossAxisAlignment.center
              : CrossAxisAlignment.start,
          children: [
            Text(
              context.tr('account.app_version', args: {'version': appVersion}),
              style: widget.style,
              textAlign: align,
            ),
            const SizedBox(height: 4),
            Text(
              context.tr('account.server_version', args: {'version': shown}),
              style: widget.style,
              textAlign: align,
            ),
          ],
        );
      },
    );
  }
}
