import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/components/widgets/load_state_view.dart';
import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/localization/tr.dart';
import '../../../core/models/auth_user.dart';
import '../../../core/models/erp_codes.dart';
import '../../../core/paging/load_cubit.dart';
import '../../../core/session/session_cubit.dart';
import '../../team/data/team_members.dart';
import '../../team/data/team_repository.dart';
import 'lead_widgets.dart';
import 'member_screen.dart';
import 'member_targets_screen.dart';
import 'truck_change_screen.dart';
import 'zone_move_screen.dart';

/// Who may act on a member from the app: the superviseur (plan 40g, section
/// 2). The chef de zone does these on the web.
bool canActOnMembers(AuthUser? user) => user?.role == Role.supervisor;

/// Opens the actions of [userId] above the current tab.
Future<void> openMemberActions(
  BuildContext context,
  String userId, {
  String? period,
  String? today,
}) => Navigator.of(context, rootNavigator: true).push(
  MaterialPageRoute<void>(
    builder: (_) =>
        MemberActionsScreen(userId: userId, period: period, today: today),
  ),
);

/// The superviseur's four actions on one member (phase 40g task 05): move a
/// vendeur or a pré-vendeur to another zone, change a pré-vendeur's livreur,
/// edit one day of his route, enter his targets. The member comes from
/// `GET /users/sellers?orderTakers=true` (the API's team); someone outside
/// it gets no action. Each action shows only with the module and the right
/// it needs; the API refuses anyway.
class MemberActionsScreen extends StatelessWidget {
  const MemberActionsScreen({
    super.key,
    required this.userId,
    this.period,
    this.today,
  });

  final String userId;

  /// The month of the screen that opened it (targets).
  final String? period;

  /// The API's day the screen that opened it read (targets' month limit).
  final String? today;

  @override
  Widget build(BuildContext context) => BlocProvider(
    create: (_) =>
        LoadCubit<List<TeamMember>>(() => getIt<TeamRepository>().members())
          ..load(),
    child:
        BlocBuilder<LoadCubit<List<TeamMember>>, LoadState<List<TeamMember>>>(
          builder: (context, state) {
            final cubit = context.read<LoadCubit<List<TeamMember>>>();
            return Scaffold(
              appBar: AppBar(title: Text(context.tr('action.title'))),
              body: LoadStateView<List<TeamMember>>(
                state: state,
                onRetry: cubit.load,
                skeleton: const ListSkeleton(),
                builder: (context, team) {
                  final member = team.where((m) => m.id == userId).firstOrNull;
                  return RefreshIndicator(
                    onRefresh: cubit.load,
                    child: member == null || !_actsOn(member.role)
                        ? ListView(
                            padding: const EdgeInsets.all(AppSpacing.lg),
                            children: [
                              LeadNote(
                                key: const Key('action-not-in-team'),
                                text: context.tr('action.not_in_team'),
                                icon: Icons.person_off_outlined,
                              ),
                            ],
                          )
                        : _Actions(
                            member: member,
                            period: period,
                            today: today,
                            onChanged: cubit.load,
                          ),
                  );
                },
              ),
            );
          },
        ),
  );

  static bool _actsOn(String role) =>
      role == Role.seller || role == Role.prevendeur;
}

class _Actions extends StatelessWidget {
  const _Actions({
    required this.member,
    required this.period,
    required this.onChanged,
    this.today,
  });

  final TeamMember member;
  final String? period;
  final String? today;
  final Future<void> Function() onChanged;

  Future<void> _push(BuildContext context, Widget screen) async {
    await Navigator.of(
      context,
    ).push(MaterialPageRoute<void>(builder: (_) => screen));
    await onChanged();
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<SessionCubit>().state.user;
    final m = member;
    final truck = m.linkedVehicle;
    final hasZones = user?.hasFeature(Feature.salesForce) ?? false;
    final hasRoutes = user?.hasFeature(Feature.tournees) ?? false;
    final hasTargets =
        (user?.hasFeature(Feature.incentives) ?? false) &&
        ((user?.can(Permission.targetsView) ?? false) ||
            (user?.can(Permission.targetsEdit) ?? false));
    return ListView(
      padding: const EdgeInsets.fromLTRB(
        AppSpacing.lg,
        AppSpacing.md,
        AppSpacing.lg,
        AppSpacing.xxl,
      ),
      children: [
        Text(m.fullName, style: AppTextStyles.h2),
        Text(
          context.tr('roles.${m.role}'),
          style: AppTextStyles.body.copyWith(color: context.textMuted),
        ),
        if (hasZones) ...[
          AppSpacing.gapMd,
          _ActionTile(
            key: const Key('action-zone'),
            icon: Icons.map_outlined,
            title: context.tr('action.zone'),
            help: context.tr('action.zone_help'),
            onTap: () =>
                _push(context, ZoneMoveScreen(userId: m.id, name: m.fullName)),
          ),
        ],
        if (m.role == Role.prevendeur && hasRoutes) ...[
          AppSpacing.gapMd,
          _ActionTile(
            key: const Key('action-livreur'),
            icon: Icons.local_shipping_outlined,
            title: context.tr('action.livreur'),
            help: truck == null
                ? context.tr('action.livreur_help_none')
                : context.tr(
                    'action.livreur_help',
                    args: {
                      'truck': truck.name,
                      'driver':
                          truck.driver?.fullName ??
                          context.tr('action.livreur_no_driver'),
                    },
                  ),
            onTap: () => _push(
              context,
              TruckChangeScreen(userId: m.id, name: m.fullName, current: truck),
            ),
          ),
        ],
        if (hasRoutes) ...[
          AppSpacing.gapMd,
          _ActionTile(
            key: const Key('action-route-day'),
            icon: Icons.edit_calendar_outlined,
            title: context.tr('action.route_day'),
            help: context.tr('action.route_day_help'),
            onTap: () => _push(
              context,
              MemberScreen(userId: m.id, period: period, initialTab: 1),
            ),
          ),
        ],
        if (hasTargets) ...[
          AppSpacing.gapMd,
          _ActionTile(
            key: const Key('action-targets'),
            icon: Icons.flag_outlined,
            title: context.tr('action.targets'),
            help: context.tr('action.targets_help'),
            onTap: () => _push(
              context,
              MemberTargetsScreen(userId: m.id, period: period, today: today),
            ),
          ),
        ],
      ],
    );
  }
}

class _ActionTile extends StatelessWidget {
  const _ActionTile({
    super.key,
    required this.icon,
    required this.title,
    required this.help,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String help;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => AppCard(
    onTap: onTap,
    child: Row(
      children: [
        Icon(icon, size: 28, color: Theme.of(context).colorScheme.primary),
        const SizedBox(width: AppSpacing.md),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: AppTextStyles.bodyLarge.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
              Text(
                help,
                style: AppTextStyles.body.copyWith(color: context.textMuted),
              ),
            ],
          ),
        ),
        Icon(
          Directionality.of(context) == TextDirection.rtl
              ? Icons.chevron_left
              : Icons.chevron_right,
          color: context.textMuted,
        ),
      ],
    ),
  );
}
