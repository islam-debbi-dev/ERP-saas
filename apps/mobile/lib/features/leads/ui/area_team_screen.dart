import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/components/widgets/load_state_view.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/design/design.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_result.dart';
import '../../../core/paging/load_cubit.dart';
import '../../../core/session/session_cubit.dart';
import '../../main_screen/ui/widgets/custom_bottom_navigation.dart';
import '../../team/data/team_repository.dart';
import '../data/lead_models.dart';
import '../data/leads_repository.dart';
import '../logic/lead_logic.dart';

/// The chef de zone's team: each superviseur, then the groups.
class AreaTeam {
  const AreaTeam({required this.groups, this.flat = false});

  final List<TeamGroup> groups;

  /// From `/users/sellers?orderTakers=true` (no tree): one list, no
  /// superviseur headers.
  final bool flat;
}

/// "Équipe" of the chef de zone (phase 40g): his superviseurs and their
/// sellers and pré-vendeurs (`GET /users/team`), each opening the member
/// page. Without the tree (module SALES_FORCE off) the flat list of
/// `GET /users/sellers?orderTakers=true` (note A3).
class AreaTeamScreen extends StatelessWidget {
  const AreaTeamScreen({super.key, this.onOpenMember});

  final void Function(BuildContext context, String userId)? onOpenMember;

  static Future<ApiResult<AreaTeam>> load(String selfId) async {
    final tree = await getIt<LeadsRepository>().teamTree();
    if (tree case Success(:final data)) {
      return Success(AreaTeam(groups: leadTeamGroups(data, selfId: selfId)));
    }
    final flat = await getIt<TeamRepository>().members();
    return switch (flat) {
      Failure(:final error) => Failure(error),
      Success(:final data) => Success(
        AreaTeam(
          flat: true,
          groups: [
            TeamGroup(
              lead: null,
              members: [
                for (final m in data)
                  if (memberPageRoles.contains(m.role))
                    TeamNode(id: m.id, fullName: m.fullName, role: m.role),
              ],
            ),
          ],
        ),
      ),
    };
  }

  @override
  Widget build(BuildContext context) {
    final selfId = context.read<SessionCubit>().state.user?.id ?? '';
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('lead.team_title'))),
      body: BlocProvider(
        create: (_) => LoadCubit<AreaTeam>(() => load(selfId))..load(),
        child: BlocBuilder<LoadCubit<AreaTeam>, LoadState<AreaTeam>>(
          builder: (context, state) {
            final cubit = context.read<LoadCubit<AreaTeam>>();
            return LoadStateView<AreaTeam>(
              state: state,
              onRetry: cubit.load,
              skeleton: const ListSkeleton(),
              builder: (context, team) => RefreshIndicator(
                onRefresh: cubit.load,
                child: _TeamList(team: team, onOpenMember: onOpenMember),
              ),
            );
          },
        ),
      ),
    );
  }
}

class _TeamList extends StatelessWidget {
  const _TeamList({required this.team, this.onOpenMember});

  final AreaTeam team;
  final void Function(BuildContext context, String userId)? onOpenMember;

  @override
  Widget build(BuildContext context) {
    final empty = team.groups.every((g) => g.members.isEmpty && g.lead == null);
    return ListView(
      key: const Key('area-team-list'),
      padding: EdgeInsetsDirectional.fromSTEB(
        AppSpacing.lg,
        AppSpacing.sm,
        AppSpacing.lg,
        CustomBottomNavigation.listEnd(context),
      ),
      children: [
        if (empty)
          AppEmptyState(
            icon: Icons.group_outlined,
            title: context.tr('lead.no_members'),
            message: context.tr('lead.no_members_help'),
          ),
        for (final g in team.groups) ...[
          if (!team.flat) ...[AppSpacing.gapMd, _GroupHeader(lead: g.lead)],
          if (g.members.isEmpty && g.lead != null)
            Padding(
              padding: const EdgeInsets.only(top: AppSpacing.sm),
              child: Text(
                context.tr('lead.team_lead_empty'),
                style: AppTextStyles.body.copyWith(color: context.textMuted),
              ),
            ),
          for (final m in g.members) ...[
            AppSpacing.gapSm,
            _MemberTile(
              member: m,
              onTap: onOpenMember == null
                  ? null
                  : () => onOpenMember!(context, m.id),
            ),
          ],
        ],
      ],
    );
  }
}

class _GroupHeader extends StatelessWidget {
  const _GroupHeader({required this.lead});

  final TeamNode? lead;

  @override
  Widget build(BuildContext context) {
    final l = lead;
    return Row(
      children: [
        Icon(Icons.groups_outlined, color: context.textMain),
        const SizedBox(width: AppSpacing.sm),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                l?.fullName ?? context.tr('lead.team_direct'),
                style: AppTextStyles.h3,
              ),
              if (l != null)
                Text(
                  context.tr('roles.${l.role}'),
                  style: AppTextStyles.body.copyWith(color: context.textMuted),
                ),
            ],
          ),
        ),
      ],
    );
  }
}

class _MemberTile extends StatelessWidget {
  const _MemberTile({required this.member, this.onTap});

  final TeamNode member;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => AppCard(
    key: Key('team-member-${member.id}'),
    onTap: onTap,
    padding: const EdgeInsets.all(AppSpacing.md),
    child: ConstrainedBox(
      constraints: const BoxConstraints(minHeight: AppSpacing.minTouch),
      child: Row(
        children: [
          Icon(Icons.person_outline, color: context.textMain),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  member.fullName,
                  style: AppTextStyles.bodyLarge.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
                Text(
                  context.tr('roles.${member.role}'),
                  style: AppTextStyles.body.copyWith(color: context.textMuted),
                ),
              ],
            ),
          ),
          if (onTap != null)
            Icon(Icons.chevron_right, color: context.textMuted),
        ],
      ),
    ),
  );
}
