import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/config/app_env.dart';
import '../../../core/design/design.dart';
import '../../../core/helpers/url_helper.dart';
import '../../../core/localization/tr.dart';
import '../../../core/session/session_cubit.dart';
import '../../../core/session/session_state.dart';
import 'widgets/auth_scaffold.dart';

/// An authenticated user the app does not serve: an office role (owner,
/// manager → the web dashboard) or a tenant without the mobile module. The
/// session was already closed on the API.
class RefusedScreen extends StatelessWidget {
  const RefusedScreen({super.key, required this.refusal});

  final Refusal refusal;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final dashboard = AppEnv.dashboardUrl;
    final (title, message) = switch (refusal) {
      Refusal.officeRole => ('refusal.office_title', 'refusal.office_message'),
      Refusal.noMobileApp => (
        'refusal.no_mobile_title',
        'refusal.no_mobile_message',
      ),
    };
    return AuthScaffold(
      showBack: false,
      title: context.tr(title),
      subtitle: context.tr(message),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (refusal == Refusal.officeRole && dashboard.isNotEmpty) ...[
            // The URL itself, readable and LTR, for typing on a PC.
            SelectableText(
              dashboard,
              textAlign: TextAlign.center,
              textDirection: TextDirection.ltr,
              style: text.bodyMedium,
            ),
            const SizedBox(height: AppSpacing.xl),
            AppButton(
              label: context.tr('refusal.open_dashboard'),
              icon: Icons.open_in_new,
              onPressed: () => UrlHelper.launchUrl(context, dashboard),
            ),
            const SizedBox(height: AppSpacing.md),
          ],
          AppButton(
            label: context.tr('refusal.back_to_login'),
            variant: AppButtonVariant.secondary,
            onPressed: () => context.read<SessionCubit>().backToLogin(),
          ),
        ],
      ),
    );
  }
}
