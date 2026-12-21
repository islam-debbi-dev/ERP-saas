import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/design/design.dart';
import '../../../core/helpers/text_direction.dart';
import '../../../core/localization/tr.dart';
import '../data/app_update_info.dart';
import '../logic/app_update_cubit.dart';
import '../logic/app_update_state.dart';

/// Opens the APK link; answers whether something took it.
typedef OpenDownload = Future<bool> Function(Uri url);

Future<bool> _openInBrowser(Uri url) =>
    launchUrl(url, mode: LaunchMode.externalApplication);

/// Lays the update screen or dialog over the whole app. It sits above the
/// router, so a navigation cannot drop it: no Navigator or Overlay here (no
/// showDialog, tooltip or SelectableText).
class AppUpdateGate extends StatefulWidget {
  const AppUpdateGate({
    super.key,
    required this.cubit,
    required this.child,
    this.openDownload = _openInBrowser,
  });

  final AppUpdateCubit cubit;
  final Widget child;
  final OpenDownload openDownload;

  @override
  State<AppUpdateGate> createState() => _AppUpdateGateState();
}

/// The gate is built before the router, so it is asked about the system back
/// first.
class _AppUpdateGateState extends State<AppUpdateGate>
    with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    unawaited(widget.cubit.check());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(widget.cubit.check());
  }

  @override
  Future<bool> didPopRoute() async => _back();

  // Android's predictive back gesture: claim it, or the page under the
  // overlay would pop.
  @override
  bool handleStartBackGesture(PredictiveBackEvent backEvent) =>
      widget.cubit.state is! AppUpdateNone;

  @override
  void handleCommitBackGesture() => _back();

  bool _back() {
    switch (widget.cubit.state) {
      case AppUpdateNone():
        return false;
      case AppUpdateOptional():
        unawaited(widget.cubit.dismiss());
      case AppUpdateRequired():
        unawaited(SystemNavigator.pop());
    }
    return true;
  }

  Future<bool> _download(AppUpdateInfo info) async {
    try {
      return await widget.openDownload(Uri.parse(info.apkUrl!));
    } catch (_) {
      return false;
    }
  }

  @override
  Widget build(BuildContext context) {
    return BlocBuilder<AppUpdateCubit, AppUpdateState>(
      bloc: widget.cubit,
      builder: (context, state) {
        final covered = state is! AppUpdateNone;
        return Stack(
          fit: StackFit.expand,
          children: [
            // Always the first child with the same wrappers: an open basket
            // keeps its state when the overlay comes and goes.
            ExcludeSemantics(
              excluding: covered,
              child: ExcludeFocus(
                excluding: covered,
                child: IgnorePointer(ignoring: covered, child: widget.child),
              ),
            ),
            ...switch (state) {
              AppUpdateNone() => const <Widget>[],
              AppUpdateOptional(:final info) => [
                ModalBarrier(
                  color: Colors.black54,
                  onDismiss: widget.cubit.dismiss,
                ),
                _OptionalDialog(
                  info: info,
                  onDownload: () async {
                    final opened = await _download(info);
                    if (opened) widget.cubit.downloadStarted();
                    return opened;
                  },
                  onLater: widget.cubit.dismiss,
                ),
              ],
              AppUpdateRequired(:final info) => [
                _RequiredScreen(info: info, onDownload: () => _download(info)),
              ],
            },
          ],
        );
      },
    );
  }
}

class _RequiredScreen extends StatelessWidget {
  const _RequiredScreen({required this.info, required this.onDownload});

  final AppUpdateInfo info;
  final Future<bool> Function() onDownload;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Material(
      color: Theme.of(context).scaffoldBackgroundColor,
      child: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(AppSpacing.xl),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Icon(
                    Icons.system_update_outlined,
                    size: 48,
                    color: context.textMuted,
                  ),
                  const SizedBox(height: AppSpacing.lg),
                  Text(
                    context.tr('update.required_title'),
                    style: text.headlineSmall,
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  Text(
                    context.tr('update.required_message'),
                    style: text.bodyLarge?.copyWith(color: context.textMuted),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  AppButton(
                    label: context.tr('update.download'),
                    icon: Icons.download,
                    onPressed: onDownload,
                  ),
                  const SizedBox(height: AppSpacing.md),
                  // Readable, to type into a browser if the button fails.
                  Text(
                    info.apkUrl!,
                    textAlign: TextAlign.center,
                    textDirection: TextDirection.ltr,
                    style: text.bodySmall?.copyWith(color: context.textMuted),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _OptionalDialog extends StatefulWidget {
  const _OptionalDialog({
    required this.info,
    required this.onDownload,
    required this.onLater,
  });

  final AppUpdateInfo info;
  final Future<bool> Function() onDownload;
  final VoidCallback onLater;

  @override
  State<_OptionalDialog> createState() => _OptionalDialogState();
}

class _OptionalDialogState extends State<_OptionalDialog> {
  /// The browser did not open: show the link instead of doing nothing.
  bool _failed = false;

  Future<void> _download() async {
    final opened = await widget.onDownload();
    if (!opened && mounted) setState(() => _failed = true);
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final notes = widget.info.notes?.trim() ?? '';
    return SafeArea(
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.lg),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 440),
            child: Semantics(
              scopesRoute: true,
              namesRoute: true,
              explicitChildNodes: true,
              label: context.tr('update.optional_title'),
              child: Material(
                color: Theme.of(context).colorScheme.surface,
                borderRadius: BorderRadius.circular(20),
                clipBehavior: Clip.antiAlias,
                child: Padding(
                  padding: const EdgeInsets.all(AppSpacing.xl),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Flexible(
                        child: SingleChildScrollView(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Text(
                                context.tr('update.optional_title'),
                                style: text.titleLarge,
                              ),
                              const SizedBox(height: AppSpacing.sm),
                              Text(
                                context.tr(
                                  'update.version',
                                  args: {
                                    // Kept left to right inside Arabic.
                                    'version':
                                        '\u2066${widget.info.latest}\u2069',
                                  },
                                ),
                                style: text.bodyMedium?.copyWith(
                                  color: context.textMuted,
                                ),
                              ),
                              if (notes.isNotEmpty) ...[
                                const SizedBox(height: AppSpacing.md),
                                Text(
                                  notes,
                                  textDirection: textDirectionOf(notes),
                                  style: text.bodyLarge,
                                ),
                              ],
                              if (_failed) ...[
                                const SizedBox(height: AppSpacing.md),
                                Text(
                                  widget.info.apkUrl!,
                                  textDirection: TextDirection.ltr,
                                  style: text.bodySmall,
                                ),
                              ],
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: AppSpacing.lg),
                      AppButton(
                        label: context.tr('update.download'),
                        icon: Icons.download,
                        onPressed: _download,
                      ),
                      const SizedBox(height: AppSpacing.sm),
                      AppButton(
                        label: context.tr('update.later'),
                        variant: AppButtonVariant.text,
                        onPressed: widget.onLater,
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
