import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';

import '../../../core/components/widgets/buttons/common_list_button.dart';
import '../../../core/components/widgets/buttons/theme_and_long.dart';
import '../../../core/design/design.dart';
import '../../../core/localization/tr.dart';
import '../../../core/router/routes.dart';
import '../../../core/session/session_cubit.dart';
import '../../offline/ui/my_operations_screen.dart';
import '../../offline/ui/offline_strip.dart';
import '../../printing/data/ticket_print_service.dart';
import 'widgets/user_card.dart';
import 'widgets/version_rows.dart';
import '../../main_screen/ui/widgets/custom_bottom_navigation.dart';

/// An entry of the role's "Plus" menu (objectifs, mes ventes...).
class MoreItem {
  const MoreItem({
    required this.labelKey,
    required this.icon,
    required this.onTap,
  });

  final String labelKey;
  final IconData icon;
  final void Function(BuildContext context) onTap;
}

/// The "Plus" tab: the role's own menu ([menu]), then the signed-in user,
/// settings (language, theme), password, help, privacy and logout.
class AccountScreen extends StatefulWidget {
  const AccountScreen({super.key, this.menu = const []});

  final List<MoreItem> menu;

  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> {
  @override
  void initState() {
    super.initState();
    // Picks up rights changed on the web since the last visit.
    context.read<SessionCubit>().refreshUser();
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<SessionCubit>().state.user;
    return Scaffold(
      appBar: AppBar(
        title: Text(
          context.tr(widget.menu.isEmpty ? 'account.title' : 'tabs.more'),
        ),
      ),
      body: RefreshIndicator(
        onRefresh: context.read<SessionCubit>().refreshUser,
        child: ListView(
          padding: EdgeInsets.only(
            top: AppSpacing.md,
            bottom: CustomBottomNavigation.listEnd(context),
          ),
          children: [
            if (user != null) UserCard(user: user),
            if (widget.menu.isNotEmpty) ...[
              SectionTitle(context.tr('more.my_work')),
              for (final item in widget.menu)
                _item(
                  context,
                  item.labelKey,
                  item.icon,
                  () => item.onTap(context),
                ),
            ],
            const MyOperationsTile(),
            SectionTitle(context.tr('account.settings')),
            const ThemeAndLangWidget(),
            _item(
              context,
              'account.change_password',
              Icons.lock_outline,
              () => context.push(Routes.changePassword),
            ),
            if (TicketPrintService.available)
              _item(
                context,
                'printer.title',
                Icons.print_outlined,
                () => context.push(Routes.printer),
              ),
            SectionTitle(context.tr('account.support')),
            _item(
              context,
              'account.help',
              Icons.help_outline,
              () => context.push(Routes.helpCenter),
            ),
            _item(
              context,
              'account.privacy',
              Icons.privacy_tip_outlined,
              () => context.push(Routes.privacyPolicy),
            ),
            const SizedBox(height: AppSpacing.lg),
            CommonListButton.logout(
              label: context.tr('account.logout'),
              onPressed: () => _logout(context),
            ),
            const VersionRows(),
          ],
        ),
      ),
    );
  }

  Widget _item(
    BuildContext context,
    String labelKey,
    IconData icon,
    VoidCallback onTap,
  ) {
    final color = context.textMain;
    return CommonListButton(
      label: context.tr(labelKey),
      leadingIcon: icon,
      trailingIcon: Icons.arrow_forward_ios,
      normalColor: Theme.of(context).cardColor,
      textColor: color,
      iconColor: color,
      onPressed: onTap,
    );
  }

  Future<void> _logout(BuildContext context) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text(dialog.tr('account.logout_confirm_title')),
        content: Text(dialog.tr('account.logout_confirm_message')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog, false),
            child: Text(dialog.tr('common.cancel')),
          ),
          TextButton(
            onPressed: () => Navigator.pop(dialog, true),
            child: Text(dialog.tr('account.logout')),
          ),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    await logoutOrExplain(context);
  }
}

/// Signs out, or says why not: operations of this phone still wait to be sent.
Future<void> logoutOrExplain(BuildContext context) async {
  final done = await context.read<SessionCubit>().logout();
  if (done || !context.mounted) return;
  await showDialog<void>(
    context: context,
    builder: (dialog) => AlertDialog(
      title: Text(dialog.tr('offline.logout_title')),
      content: Text(dialog.tr('offline.logout_message')),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(dialog),
          child: Text(dialog.tr('common.cancel')),
        ),
        TextButton(
          onPressed: () {
            Navigator.pop(dialog);
            openMyOperations(context);
          },
          child: Text(dialog.tr('offline.title')),
        ),
      ],
    ),
  );
}

class SectionTitle extends StatelessWidget {
  const SectionTitle(this.title, {super.key});

  final String title;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsetsDirectional.only(
        start: 20,
        end: 16,
        top: 20,
        bottom: 12,
      ),
      child: Text(
        title,
        style: Theme.of(context).textTheme.titleMedium?.copyWith(fontSize: 20),
      ),
    );
  }
}
