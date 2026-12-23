import 'package:flutter/material.dart';

import '../../../core/design/design.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/error_messages.dart';
import '../../../core/offline/offline_service.dart';

/// "Préparer ma journée": how old the downloaded day is, and the button that
/// downloads it again. Nothing while the offline mode is off.
class DayCard extends StatefulWidget {
  const DayCard({super.key});

  @override
  State<DayCard> createState() => _DayCardState();
}

class _DayCardState extends State<DayCard> {
  bool _busy = false;
  ApiError? _error;

  Future<void> _prepare() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final error = await OfflineService.prepareDay();
    if (!mounted) return;
    setState(() {
      _busy = false;
      _error = error;
    });
  }

  @override
  Widget build(BuildContext context) {
    final changes = OfflineService.dayChanges();
    if (changes == null || OfflineService.day() == null) {
      return const SizedBox.shrink();
    }
    final text = Theme.of(context).textTheme;
    return ValueListenableBuilder<int>(
      valueListenable: changes,
      builder: (context, _, _) {
        final day = OfflineService.day();
        final ready = day?.usable ?? false;
        return Padding(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.lg,
            AppSpacing.lg,
            AppSpacing.lg,
            0,
          ),
          child: AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Icon(
                      ready
                          ? Icons.offline_pin_outlined
                          : Icons.download_for_offline_outlined,
                      color: ready ? AppColors.success : AppColors.warning,
                    ),
                    AppSpacing.gapSm,
                    Expanded(
                      child: Text(
                        context.tr('offline.day_title'),
                        style: text.titleMedium,
                      ),
                    ),
                  ],
                ),
                AppSpacing.gapXs,
                Text(
                  ready
                      ? context.tr(
                          'offline.day_ready',
                          args: {'time': day!.label!},
                        )
                      : context.tr('offline.day_missing'),
                ),
                if (_error != null) ...[
                  AppSpacing.gapXs,
                  Text(
                    apiErrorText(context, _error!),
                    style: text.bodySmall?.copyWith(color: AppColors.error),
                  ),
                ],
                AppSpacing.gapSm,
                AppButton(
                  label: context.tr('offline.day_prepare'),
                  icon: Icons.download_outlined,
                  variant: AppButtonVariant.outline,
                  loading: _busy,
                  onPressed: _prepare,
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}
