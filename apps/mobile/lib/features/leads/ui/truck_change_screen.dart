import 'package:flutter/material.dart';

import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/api_result.dart';
import '../../../core/network/error_messages.dart';
import '../../team/data/team_members.dart';
import '../data/actions_repository.dart';
import 'action_widgets.dart';
import 'lead_widgets.dart';

/// Changes a pré-vendeur's livreur. Phase 40d stores it as a linked truck:
/// the livreur is the truck's driver. `GET /users/:id/linkable-vehicles`
/// lists the trucks the superviseur may give him, each with its driver;
/// `PUT /users/:id/linked-vehicle {vehicleId}` saves (null: no truck, the
/// superviseur assigns his commandes). Commandes already confirmed keep
/// their livreur (the API's rule; the screen says it).
class TruckChangeScreen extends StatefulWidget {
  const TruckChangeScreen({
    super.key,
    required this.userId,
    required this.name,
    this.current,
  });

  final String userId;
  final String name;

  /// His truck now (`GET /users/sellers`), null when none.
  final LinkedVehicle? current;

  @override
  State<TruckChangeScreen> createState() => _TruckChangeScreenState();
}

/// The "no truck" choice.
const _none = '';

String truckLine(BuildContext context, LinkedVehicle v) {
  final driver = v.driver;
  return driver == null
      ? context.tr('action.livreur_no_driver')
      : context.tr('action.livreur_driver', args: {'name': driver.fullName});
}

class _TruckChangeScreenState extends State<TruckChangeScreen> {
  final _repo = getIt<MemberActionsRepository>();

  late LinkedVehicle? _current = widget.current;
  List<LinkedVehicle>? _trucks;
  ApiError? _loadError;
  bool _loading = true;

  String? _picked;
  bool _askPick = false;
  bool _saving = false;
  ApiError? _saveError;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final r = await _repo.linkableVehicles(widget.userId);
    if (!mounted) return;
    setState(() {
      _loading = false;
      switch (r) {
        case Success(:final data):
          _trucks = data;
          _loadError = null;
        case Failure(:final error):
          _loadError = error;
      }
    });
  }

  Future<void> _save() async {
    final picked = _picked;
    if (picked == null || picked == (_current?.id ?? _none)) {
      setState(() => _askPick = true);
      return;
    }
    final truck = _trucks?.where((t) => t.id == picked).firstOrNull;
    final label = truck == null
        ? context.tr('action.livreur_none_option')
        : '${truck.name} · ${truckLine(context, truck)}';
    final ok = await confirmAction(
      context,
      title: context.tr('action.livreur_confirm_title'),
      message:
          '${context.tr('action.livreur_confirm', args: {'name': widget.name, 'truck': label})}\n\n'
          '${context.tr('action.livreur_note')}',
    );
    if (!ok || !mounted) return;
    setState(() {
      _saving = true;
      _saveError = null;
    });
    final r = await _repo.setLinkedVehicle(
      widget.userId,
      picked == _none ? null : picked,
    );
    if (!mounted) return;
    switch (r) {
      case Success(:final data):
        setState(() {
          _saving = false;
          _current = data.vehicle;
          _picked = null;
        });
        showActionDone(
          context,
          context.tr('action.livreur_done', args: {'name': widget.name}),
        );
        await _load();
      case Failure(:final error):
        setState(() {
          _saving = false;
          _saveError = error;
        });
    }
  }

  @override
  Widget build(BuildContext context) {
    final trucks = _trucks;
    final current = _current;
    final Widget body;
    if (trucks == null) {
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
      final currentId = current?.id ?? _none;
      Widget choice(String id, String title, String? subtitle) => ChoiceTile(
        key: Key(id == _none ? 'truck-none' : 'truck-$id'),
        title: title,
        subtitle: subtitle,
        badge: id == currentId ? context.tr('action.livreur_current') : null,
        selected: id == _picked,
        onTap: id == currentId
            ? null
            : () => setState(() {
                _picked = id;
                _askPick = false;
              }),
      );
      body = RefreshIndicator(
        onRefresh: _load,
        child: ActionScrollList(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.lg,
            AppSpacing.md,
            AppSpacing.lg,
            AppSpacing.xxl,
          ),
          children: [
            Text(widget.name, style: AppTextStyles.h2),
            AppSpacing.gapMd,
            AppCard(
              key: const Key('livreur-current'),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    context.tr('action.livreur_current'),
                    style: AppTextStyles.body.copyWith(
                      color: context.textMuted,
                    ),
                  ),
                  Text(
                    current?.name ?? context.tr('action.livreur_no_truck'),
                    style: AppTextStyles.h3,
                  ),
                  Text(
                    current == null
                        ? context.tr('action.livreur_help_none')
                        : truckLine(context, current),
                    style: AppTextStyles.body,
                  ),
                ],
              ),
            ),
            AppSpacing.gapMd,
            LeadNote(
              key: const Key('livreur-note'),
              text: context.tr('action.livreur_note'),
            ),
            LeadSection(
              title: context.tr('action.livreur_pick'),
              children: [
                if (trucks.isEmpty)
                  LeadNote(text: context.tr('action.livreur_no_trucks')),
                if (_askPick)
                  LeadNote(
                    text: context.tr('action.livreur_pick_first'),
                    icon: Icons.touch_app_outlined,
                  ),
                for (final t in trucks)
                  choice(t.id, t.name, truckLine(context, t)),
                choice(_none, context.tr('action.livreur_none_option'), null),
              ],
            ),
          ],
        ),
      );
    }
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('action.livreur'))),
      body: body,
      bottomNavigationBar: trucks == null
          ? null
          : ActionBottomBar(
              error: _saveError == null
                  ? null
                  : ActionErrorCard(error: _saveError!),
              child: AppButton(
                key: const Key('livreur-save'),
                label: context.tr('action.livreur_save'),
                icon: Icons.local_shipping_outlined,
                loading: _saving,
                onPressed: _save,
              ),
            ),
    );
  }
}
