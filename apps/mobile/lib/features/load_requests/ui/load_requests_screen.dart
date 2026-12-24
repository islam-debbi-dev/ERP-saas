import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';

import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/error_messages.dart';
import '../data/load_request_models.dart';
import '../logic/my_load_requests_cubit.dart';
import 'load_request_widgets.dart';

/// What the screens under "Mon camion" share: the requests as last read, a
/// skeleton or an error until then.
class MineView extends StatefulWidget {
  const MineView({super.key, required this.builder});

  final Widget Function(BuildContext context, LoadRequestMine mine) builder;

  @override
  State<MineView> createState() => _MineViewState();
}

class _MineViewState extends State<MineView> {
  final _app = getIt<MyLoadRequestsCubit>();

  @override
  void initState() {
    super.initState();
    if (_app.state.mine == null) _app.refresh();
  }

  @override
  Widget build(BuildContext context) =>
      BlocBuilder<MyLoadRequestsCubit, MyLoadRequestsState>(
        bloc: _app,
        builder: (context, s) {
          final mine = s.mine;
          if (mine != null) {
            return RefreshIndicator(
              onRefresh: _app.refresh,
              child: widget.builder(context, mine),
            );
          }
          final error = s.error;
          if (error == null) return const ListSkeleton(rows: 4, rowHeight: 72);
          return AppErrorState(
            title: context.tr('load_requests.load_failed'),
            message: apiErrorText(context, error),
            retryLabel: context.tr('common.retry'),
            onRetry: _app.refresh,
          );
        },
      );
}

/// "Mes demandes": the last 10 handled.
class LoadRequestsScreen extends StatelessWidget {
  const LoadRequestsScreen({super.key, required this.basePath});

  final String basePath;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(context.tr('load_requests.mine'))),
    body: MineView(
      builder: (context, mine) {
        final text = Theme.of(context).textTheme;
        if (mine.recent.isEmpty) {
          return MessageBody(
            icon: Icons.history,
            text: context.tr('load_requests.empty'),
          );
        }
        return ListView.separated(
          padding: const EdgeInsets.all(AppSpacing.lg),
          itemCount: mine.recent.length,
          separatorBuilder: (_, _) => AppSpacing.gapSm,
          itemBuilder: (context, i) {
            final r = mine.recent[i];
            final (icon, key, color) = requestStatusLook(r.status);
            return AppCard(
              onTap: () => context.push('$basePath/requests/${r.id}'),
              padding: const EdgeInsets.all(AppSpacing.md),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        ToneLine(
                          icon: icon,
                          text: context.tr(key),
                          color: toneText(context, color),
                          style: text.titleSmall,
                        ),
                        AppSpacing.gapXs,
                        Text(
                          [
                            requestTime(context, r.createdAt),
                            context.trCount('truck.line_count', r.lines.length),
                          ].join(' · '),
                          style: text.bodySmall?.copyWith(
                            color: context.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Icon(Icons.chevron_right_rounded, color: context.textMuted),
                ],
              ),
            );
          },
        );
      },
    ),
  );
}
