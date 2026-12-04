import 'package:flutter/material.dart';

import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/api_result.dart';
import '../../../core/network/error_messages.dart';
import '../../main_screen/ui/widgets/custom_bottom_navigation.dart';
import '../data/lead_models.dart';
import '../data/leads_repository.dart';

/// "Clients sans commune" of the superviseur's home counter (phase 40g):
/// the clients of his team with no commune (`GET /clients/without-commune`),
/// by name, 50 at a time. The app has no screen to set a commune: the help
/// line says where to do it.
class ClientsWithoutCommuneScreen extends StatefulWidget {
  const ClientsWithoutCommuneScreen({super.key});

  @override
  State<ClientsWithoutCommuneScreen> createState() =>
      _ClientsWithoutCommuneScreenState();
}

class _ClientsWithoutCommuneScreenState
    extends State<ClientsWithoutCommuneScreen> {
  final List<NoCommuneClient> _items = [];
  int? _total;
  String? _cursor;
  bool _loading = true;
  ApiError? _error;

  @override
  void initState() {
    super.initState();
    _load(reset: true);
  }

  Future<void> _load({required bool reset}) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final r = await getIt<LeadsRepository>().clientsWithoutCommune(
      cursor: reset ? null : _cursor,
    );
    if (!mounted) return;
    setState(() {
      _loading = false;
      switch (r) {
        case Success(:final data):
          if (reset) _items.clear();
          _items.addAll(data.items);
          _total = data.total;
          _cursor = data.nextCursor;
        case Failure(:final error):
          _error = error;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('lead.no_commune_title'))),
      body: _body(context),
    );
  }

  Widget _body(BuildContext context) {
    if (_total == null) {
      if (_loading) return const ListSkeleton();
      return AppErrorState(
        title: context.tr('common.load_failed'),
        message: _error == null ? null : apiErrorText(context, _error!),
        retryLabel: context.tr('common.retry'),
        onRetry: () => _load(reset: true),
      );
    }
    return RefreshIndicator(
      onRefresh: () => _load(reset: true),
      child: ListView(
        key: const Key('no-commune-list'),
        padding: EdgeInsetsDirectional.fromSTEB(
          AppSpacing.lg,
          AppSpacing.sm,
          AppSpacing.lg,
          CustomBottomNavigation.listEnd(context),
        ),
        children: [
          if (_items.isEmpty)
            AppEmptyState(
              icon: Icons.where_to_vote_outlined,
              title: context.tr('lead.no_commune_empty'),
            )
          else ...[
            Text(
              context.tr(
                'lead.no_commune_total',
                args: {'count': Money.ltr('$_total')},
              ),
              style: AppTextStyles.h3,
            ),
            Text(
              context.tr('lead.no_commune_help'),
              style: AppTextStyles.body.copyWith(color: context.textMuted),
            ),
            for (final c in _items) ...[
              AppSpacing.gapSm,
              AppCard(
                key: Key('no-commune-${c.id}'),
                padding: const EdgeInsets.all(AppSpacing.md),
                child: Row(
                  children: [
                    Icon(Icons.location_off_outlined, color: context.textMuted),
                    const SizedBox(width: AppSpacing.md),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            c.name,
                            style: AppTextStyles.bodyLarge.copyWith(
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          Text(
                            [
                              c.code,
                              if (c.phone != null) Money.ltr(c.phone!),
                            ].join(' · '),
                            style: AppTextStyles.body.copyWith(
                              color: context.textMuted,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ],
            if (_cursor != null) ...[
              AppSpacing.gapMd,
              OutlinedButton(
                key: const Key('no-commune-more'),
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size.fromHeight(AppSpacing.minTouch),
                ),
                onPressed: _loading ? null : () => _load(reset: false),
                child: Text(context.tr('lead.load_more')),
              ),
            ],
            if (_error != null) ...[
              AppSpacing.gapSm,
              Text(
                apiErrorText(context, _error!),
                style: AppTextStyles.body.copyWith(color: AppColors.error),
              ),
            ],
          ],
        ],
      ),
    );
  }
}
