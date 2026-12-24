import 'package:flutter/material.dart';

import '../../../core/design/design.dart';
import '../../../core/localization/tr.dart';
import 'load_request_line.dart';
import 'load_request_widgets.dart';
import 'load_requests_screen.dart';

/// One request, asked and loaded line by line.
class LoadRequestDetailScreen extends StatelessWidget {
  const LoadRequestDetailScreen({super.key, required this.requestId});

  final String requestId;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(context.tr('load_requests.title'))),
    body: MineView(
      builder: (context, mine) {
        final item = [
          ?mine.pending,
          ...mine.recent,
        ].where((r) => r.id == requestId).firstOrNull;
        if (item == null) {
          return MessageBody(
            icon: Icons.search_off,
            text: context.tr('load_requests.not_found'),
          );
        }
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.lg),
          children: [
            RequestHeadCard(
              status: item.status,
              createdAt: item.createdAt,
              handledAt: item.decidedAt ?? item.cancelledAt,
              transfer: item.transfer,
              reason: item.refuseReason,
              note: item.note,
            ),
            AppSpacing.gapMd,
            for (final l in item.lines) ...[
              RequestLineCard(line: l),
              AppSpacing.gapSm,
            ],
          ],
        );
      },
    ),
  );
}
