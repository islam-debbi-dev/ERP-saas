import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/localization/tr.dart';
import '../../../core/printing/ticket_printer.dart';
import '../../../core/session/session_cubit.dart';
import '../data/sample_ticket.dart';
import '../data/ticket_print_service.dart';
import 'ticket_preview.dart';
import 'ticket_print_button.dart';

/// "Imprimante": picks one of the phone's paired Bluetooth devices, prints a
/// test ticket and shows what a ticket looks like.
class PrinterScreen extends StatefulWidget {
  const PrinterScreen({super.key, this.choosing = false});

  /// Opened by "Imprimer" without a printer: a choice closes the screen and
  /// the document prints.
  final bool choosing;

  @override
  State<PrinterScreen> createState() => _PrinterScreenState();
}

class _PrinterScreenState extends State<PrinterScreen> {
  final _service = getIt<TicketPrintService>();
  late final AppLifecycleListener _lifecycle;

  List<PairedPrinter>? _paired;
  PrinterProblem? _problem;
  PairedPrinter? _chosen;
  bool _loading = false;
  bool _testing = false;

  /// Only a return from the phone's settings reloads the list: the permission
  /// dialog also resumes the app, and reloading would ask again for ever.
  bool _inSettings = false;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(
      onResume: () {
        if (!_inSettings) return;
        _inSettings = false;
        _load();
      },
    );
    _load();
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (_loading) return;
    setState(() => _loading = true);
    final chosen = await _service.store.printer();
    List<PairedPrinter>? paired;
    PrinterProblem? problem;
    try {
      paired = await _service.printer.paired();
    } on PrinterException catch (e) {
      problem = e.problem;
    }
    if (!mounted) return;
    setState(() {
      _loading = false;
      _chosen = chosen;
      _paired = paired;
      _problem = problem;
    });
  }

  Future<void> _openSettings({bool app = false}) async {
    _inSettings = true;
    try {
      await (app
          ? _service.printer.openAppSettings()
          : _service.printer.openBluetoothSettings());
    } on PrinterException {
      _inSettings = false;
    }
  }

  Future<void> _choose(PairedPrinter printer) async {
    await _service.store.savePrinter(printer);
    if (!mounted) return;
    if (widget.choosing) return Navigator.of(context).pop(true);
    setState(() => _chosen = printer);
  }

  Future<void> _test() async {
    if (_testing) return;
    final user = context.read<SessionCubit>().state.user;
    if (user == null) return;
    setState(() => _testing = true);
    try {
      var again = true;
      while (again) {
        again = await _printSample(user.tenantId, user.tenantName);
      }
    } finally {
      if (mounted) setState(() => _testing = false);
    }
  }

  /// True when it failed and the user asks for another try.
  Future<bool> _printSample(String tenantId, String tenantName) async {
    try {
      await _service.print(
        const SampleTicket(),
        tenantId: tenantId,
        tenantName: tenantName,
      );
      if (!mounted) return false;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(context.tr('printer.test_done'))));
      return false;
    } on PrinterException catch (e) {
      if (!mounted) return false;
      final next = await showPrinterProblem(
        context,
        e.problem,
        canChange: false,
      );
      if (next == PrinterProblemAction.allow) await _openSettings(app: true);
      return next == PrinterProblemAction.retry && mounted;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('printer.title')),
        actions: [
          IconButton(
            tooltip: context.tr('printer.refresh'),
            icon: const Icon(Icons.refresh),
            onPressed: _loading ? null : _load,
          ),
        ],
      ),
      bottomNavigationBar: _chosen == null || widget.choosing
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.all(AppSpacing.lg),
                child: AppButton(
                  label: context.tr('printer.test'),
                  icon: Icons.print_outlined,
                  loading: _testing,
                  onPressed: _test,
                ),
              ),
            ),
      body: _body(context),
    );
  }

  Widget _body(BuildContext context) {
    final paired = _paired;
    if (paired == null && _problem == null) return const AppLoader();
    if (_problem != null) {
      final refused = _problem == PrinterProblem.permission;
      return AppEmptyState(
        icon: Icons.bluetooth_disabled,
        title: context.tr('printer.choose'),
        message: context.tr('printer.error_${_problem!.name}'),
        actionLabel: context.tr(refused ? 'printer.allow' : 'common.retry'),
        onAction: refused ? () => _openSettings(app: true) : _load,
      );
    }
    if (paired!.isEmpty) {
      return AppEmptyState(
        icon: Icons.print_outlined,
        title: context.tr('printer.none_title'),
        message: context.tr('printer.none_hint'),
        actionLabel: context.tr('printer.pair'),
        onAction: _openSettings,
      );
    }
    final text = Theme.of(context).textTheme;
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        Text(context.tr('printer.choose'), style: text.headlineMedium),
        const SizedBox(height: AppSpacing.xs),
        Text(
          context.tr('printer.choose_hint'),
          style: text.bodyMedium?.copyWith(color: context.textMuted),
        ),
        const SizedBox(height: AppSpacing.md),
        for (final p in paired) ...[
          _PrinterTile(
            printer: p,
            selected: p.address == _chosen?.address,
            onTap: () => _choose(p),
          ),
          const SizedBox(height: AppSpacing.sm),
        ],
        const SizedBox(height: AppSpacing.sm),
        AppButton(
          label: context.tr('printer.pair'),
          icon: Icons.bluetooth_searching,
          variant: AppButtonVariant.outline,
          onPressed: _openSettings,
        ),
        if (!widget.choosing) ...[
          const SizedBox(height: AppSpacing.xl),
          Text(context.tr('printer.preview'), style: text.titleMedium),
          const SizedBox(height: AppSpacing.sm),
          const TicketPreview(document: SampleTicket()),
        ],
      ],
    );
  }
}

class _PrinterTile extends StatelessWidget {
  const _PrinterTile({
    required this.printer,
    required this.selected,
    required this.onTap,
  });

  final PairedPrinter printer;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Semantics(
      selected: selected,
      button: true,
      child: Material(
        color: Theme.of(context).cardColor,
        shape: RoundedRectangleBorder(
          borderRadius: AppRadius.mdAll,
          side: BorderSide(
            color: selected ? scheme.primary : scheme.outlineVariant,
            width: selected ? 2 : 1,
          ),
        ),
        child: ListTile(
          minTileHeight: 64,
          shape: const RoundedRectangleBorder(borderRadius: AppRadius.mdAll),
          leading: Icon(
            printer.likelyPrinter ? Icons.print_outlined : Icons.bluetooth,
            color: scheme.primary,
          ),
          title: Text(
            printer.name,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
          subtitle: selected ? Text(context.tr('printer.selected')) : null,
          trailing: selected
              ? Icon(Icons.check_circle, color: scheme.primary)
              : null,
          onTap: onTap,
        ),
      ),
    );
  }
}
