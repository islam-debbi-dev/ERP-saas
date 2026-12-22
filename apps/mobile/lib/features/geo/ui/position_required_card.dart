import 'package:flutter/material.dart';

import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/geo/geo_service.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_error.dart';
import '../../auth/ui/widgets/form_error_banner.dart';

/// The refusal of the owner's "position obligatoire" setting: the request had
/// no position and nothing was saved.
bool isPositionRequired(ApiError? error) =>
    error != null && error.fromApi && error.code == 'GEO_POSITION_REQUIRED';

/// Shown above a field form's button on GEO_POSITION_REQUIRED: the company
/// requires the position. "Autoriser" asks the system, then goes on by
/// itself; "Ouvrir les réglages" when only the settings help; "Réessayer"
/// reads the position again. The form is not touched, and the refusal freed
/// the key: [onRetry] sends a new body.
class PositionRequiredCard extends StatefulWidget {
  const PositionRequiredCard({
    super.key,
    required this.onRetry,
    this.busy = false,
  });

  /// Reads the position and sends the form again.
  final VoidCallback onRetry;
  final bool busy;

  @override
  State<PositionRequiredCard> createState() => _PositionRequiredCardState();
}

class _PositionRequiredCardState extends State<PositionRequiredCard>
    with WidgetsBindingObserver {
  final GeoService _geo = getIt<GeoService>();

  /// Null until read.
  GeoAccess? _access;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  /// Back from the settings: the permission may have changed.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refresh();
  }

  Future<void> _refresh() async {
    final access = await _geo.access();
    if (mounted) setState(() => _access = access);
  }

  Future<void> _allow() async {
    final granted = await _geo.request();
    if (!mounted) return;
    if (granted) {
      widget.onRetry();
    } else {
      await _refresh();
    }
  }

  @override
  Widget build(BuildContext context) {
    final fix = switch (_access) {
      GeoAccess.askable => AppButton(
        key: const Key('position-allow'),
        label: context.tr('geo.allow'),
        icon: Icons.my_location,
        onPressed: widget.busy ? null : _allow,
      ),
      GeoAccess.blocked => AppButton(
        key: const Key('position-settings'),
        label: context.tr('geo.open_settings'),
        icon: Icons.settings_outlined,
        onPressed: widget.busy ? null : _geo.openSettings,
      ),
      GeoAccess.granted || null => null,
    };
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FormErrorBanner(message: context.tr('errors.GEO_POSITION_REQUIRED')),
        AppSpacing.gapSm,
        if (fix != null) ...[fix, AppSpacing.gapSm],
        AppButton(
          key: const Key('position-retry'),
          label: context.tr('common.retry'),
          icon: Icons.refresh_rounded,
          variant: AppButtonVariant.outline,
          loading: widget.busy,
          onPressed: widget.busy ? null : widget.onRetry,
        ),
      ],
    );
  }
}
