import 'package:flutter/material.dart';

import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/api_result.dart';
import '../../../core/network/error_messages.dart';
import '../data/action_models.dart';
import '../data/actions_repository.dart';
import 'action_widgets.dart';
import 'lead_widgets.dart';

/// Moves a vendeur or a pré-vendeur to another zone (phase 40b rules): the
/// zones the superviseur is responsible for (`GET /field-zones`), his current
/// zone and last moves (`GET /users/:id/zone-assignments`), then
/// `POST /users/:id/zone-assignment {zoneId}` after a confirmation that says
/// the move applies at once.
class ZoneMoveScreen extends StatefulWidget {
  const ZoneMoveScreen({super.key, required this.userId, required this.name});

  final String userId;
  final String name;

  @override
  State<ZoneMoveScreen> createState() => _ZoneMoveScreenState();
}

class _ZoneMoveScreenState extends State<ZoneMoveScreen> {
  final _repo = getIt<MemberActionsRepository>();

  List<FieldZone>? _zones;
  ZoneHistory? _history;
  ApiError? _loadError;
  bool _loading = true;

  String? _picked;
  bool _saving = false;
  ApiError? _saveError;
  bool _askPick = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final zones = _repo.zones();
    final history = _repo.zoneHistory(widget.userId);
    final z = await zones;
    final h = await history;
    if (!mounted) return;
    setState(() {
      _loading = false;
      _loadError = null;
      switch (z) {
        case Success(:final data):
          _zones = data;
        case Failure(:final error):
          _loadError = error;
      }
      switch (h) {
        case Success(:final data):
          _history = data;
          // Already there (a move whose answer was lost): nothing to pick.
          if (_picked != null && data.current?.zoneId == _picked) {
            _picked = null;
          }
        case Failure(:final error):
          _loadError ??= error;
      }
    });
  }

  Future<void> _move() async {
    final zone = _zones?.where((z) => z.id == _picked).firstOrNull;
    if (zone == null) {
      setState(() => _askPick = true);
      return;
    }
    final ok = await confirmAction(
      context,
      title: context.tr('action.zone_confirm_title'),
      message: context.tr(
        'action.zone_confirm',
        args: {'name': widget.name, 'zone': zone.name},
      ),
    );
    if (!ok || !mounted) return;
    setState(() {
      _saving = true;
      _saveError = null;
    });
    final r = await _repo.moveToZone(widget.userId, zone.id);
    if (!mounted) return;
    switch (r) {
      case Success():
        setState(() {
          _saving = false;
          _picked = null;
        });
        showActionDone(
          context,
          context.tr(
            'action.zone_done',
            args: {'name': widget.name, 'zone': zone.name},
          ),
        );
        await _load();
      case Failure(:final error):
        setState(() {
          _saving = false;
          _saveError = error;
        });
        // The server may have done it (a timeout): show where he is now.
        await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final zones = _zones;
    final history = _history;
    final Widget body;
    if (zones == null || history == null) {
      body = _loading
          ? const ListSkeleton()
          : AppErrorState(
              title: context.tr('common.load_failed'),
              message: _loadError == null
                  ? null
                  : apiErrorText(context, _loadError!),
              retryLabel: context.tr('common.retry'),
              onRetry: _load,
            );
    } else {
      body = RefreshIndicator(
        onRefresh: _load,
        child: _ZoneList(
          name: widget.name,
          zones: zones,
          history: history,
          picked: _picked,
          onPick: (id) => setState(() {
            _picked = id;
            _askPick = false;
          }),
          askPick: _askPick,
        ),
      );
    }
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('action.zone'))),
      body: body,
      bottomNavigationBar: zones == null || zones.isEmpty
          ? null
          : ActionBottomBar(
              error: _saveError == null
                  ? null
                  : ActionErrorCard(error: _saveError!),
              child: AppButton(
                key: const Key('zone-move'),
                label: context.tr('action.zone_move'),
                icon: Icons.swap_horiz,
                loading: _saving,
                onPressed: _move,
              ),
            ),
    );
  }
}

String _day(String iso) =>
    Money.ltr(AlgiersDay.display(AlgiersDay.of(DateTime.parse(iso))));

String _zoneLabel(BuildContext context, ZoneAssignment a) {
  if (a.zoneName == null) return context.tr('action.zone_communes');
  return a.zoneDeleted
      ? '${a.zoneName} · ${context.tr('action.zone_deleted')}'
      : a.zoneName!;
}

class _ZoneList extends StatelessWidget {
  const _ZoneList({
    required this.name,
    required this.zones,
    required this.history,
    required this.picked,
    required this.onPick,
    required this.askPick,
  });

  final String name;
  final List<FieldZone> zones;
  final ZoneHistory history;
  final String? picked;
  final ValueChanged<String> onPick;
  final bool askPick;

  @override
  Widget build(BuildContext context) {
    final current = history.current;
    return ActionScrollList(
      padding: const EdgeInsets.fromLTRB(
        AppSpacing.lg,
        AppSpacing.md,
        AppSpacing.lg,
        AppSpacing.xxl,
      ),
      children: [
        Text(name, style: AppTextStyles.h2),
        AppSpacing.gapMd,
        AppCard(
          key: const Key('zone-current'),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                context.tr('action.zone_current'),
                style: AppTextStyles.body.copyWith(color: context.textMuted),
              ),
              Text(
                current == null
                    ? context.tr('action.zone_none')
                    : _zoneLabel(context, current),
                style: AppTextStyles.h3,
              ),
              if (current != null)
                Text(
                  context.tr(
                    'action.zone_since',
                    args: {'date': _day(current.validFrom)},
                  ),
                  style: AppTextStyles.body,
                ),
            ],
          ),
        ),
        LeadSection(
          title: context.tr('action.zone_pick'),
          help: context.tr('action.zone_help'),
          children: [
            if (zones.isEmpty)
              LeadNote(text: context.tr('action.zone_no_zones')),
            if (askPick)
              LeadNote(
                text: context.tr('action.zone_pick_first'),
                icon: Icons.touch_app_outlined,
              ),
            for (final z in zones)
              ChoiceTile(
                key: Key('zone-${z.id}'),
                title: z.name,
                subtitle: z.parentZoneName,
                badge: z.id == current?.zoneId
                    ? context.tr('action.zone_is_current')
                    : null,
                selected: z.id == picked,
                onTap: z.id == current?.zoneId ? null : () => onPick(z.id),
              ),
          ],
        ),
        if (history.items.isNotEmpty)
          LeadSection(
            key: const Key('zone-history'),
            title: context.tr('action.zone_history'),
            children: [
              for (final a in history.items)
                AppCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        _zoneLabel(context, a),
                        style: AppTextStyles.bodyLarge.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text(
                        a.validTo == null
                            ? context.tr(
                                'action.zone_since',
                                args: {'date': _day(a.validFrom)},
                              )
                            : context.tr(
                                'action.zone_period',
                                args: {
                                  'from': _day(a.validFrom),
                                  'to': _day(a.validTo!),
                                },
                              ),
                        style: AppTextStyles.body,
                      ),
                      if (a.assignedBy != null)
                        Text(
                          context.tr(
                            'action.zone_by',
                            args: {'name': a.assignedBy!},
                          ),
                          style: AppTextStyles.body.copyWith(
                            color: context.textMuted,
                          ),
                        ),
                    ],
                  ),
                ),
            ],
          ),
      ],
    );
  }
}
