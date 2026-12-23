import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/localization/tr.dart';
import '../../../core/printing/ticket_printer.dart';
import '../../../core/session/session_cubit.dart';
import '../data/ticket_document.dart';
import '../data/ticket_print_service.dart';
import 'printer_screen.dart';

/// The bottom buttons of a saved document: "Imprimer" on its own line when
/// this phone can print [ticket], then the usual row.
class TicketActions extends StatelessWidget {
  const TicketActions({
    super.key,
    required this.ticket,
    required this.children,
  });

  /// Null when the document has no ticket.
  final TicketDocument? ticket;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final row = Row(children: children);
    if (ticket == null || !TicketPrintService.available) return row;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        TicketPrintButton(document: ticket!),
        const SizedBox(height: AppSpacing.md),
        row,
      ],
    );
  }
}

/// "Imprimer": prints [document] on the chosen printer; asks for the printer
/// the first time. A failure says what to do and offers to try again.
class TicketPrintButton extends StatefulWidget {
  const TicketPrintButton({super.key, required this.document});

  final TicketDocument document;

  @override
  State<TicketPrintButton> createState() => _TicketPrintButtonState();
}

class _TicketPrintButtonState extends State<TicketPrintButton> {
  final _service = getIt<TicketPrintService>();
  bool _busy = false;
  bool _printed = false;

  @override
  void initState() {
    super.initState();
    _readPrinted();
  }

  /// The bon provisoire became the numbered document: another ticket.
  @override
  void didUpdateWidget(TicketPrintButton old) {
    super.didUpdateWidget(old);
    if (old.document.key != widget.document.key) _readPrinted();
  }

  Future<void> _readPrinted() async {
    final printed = await _service.store.wasPrinted(widget.document.key);
    if (mounted && printed != _printed) setState(() => _printed = printed);
  }

  Future<void> _print() async {
    if (_busy) return;
    final user = context.read<SessionCubit>().state.user;
    if (user == null) return;
    setState(() => _busy = true);
    try {
      if (await _service.store.printer() == null) {
        if (!mounted || !await _choosePrinter()) return;
      }
      while (true) {
        try {
          await _service.print(
            widget.document,
            tenantId: user.tenantId,
            tenantName: user.tenantName,
          );
          if (!mounted) return;
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(context.tr('printer.printed'))),
          );
          return;
        } on PrinterException catch (e) {
          if (!mounted) return;
          final next = await showPrinterProblem(context, e.problem);
          if (!mounted) return;
          switch (next) {
            case PrinterProblemAction.retry:
              continue;
            case PrinterProblemAction.change:
              if (!await _choosePrinter()) return;
            case PrinterProblemAction.allow:
              await _service.printer.openAppSettings();
              return;
            case null:
              return;
          }
        }
      }
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        await _readPrinted();
      }
    }
  }

  /// True when a printer is chosen on the way back.
  Future<bool> _choosePrinter() async {
    final chosen = await Navigator.of(context, rootNavigator: true).push<bool>(
      MaterialPageRoute(builder: (_) => const PrinterScreen(choosing: true)),
    );
    return chosen == true && mounted;
  }

  @override
  Widget build(BuildContext context) => AppButton(
    label: context.tr(_printed ? 'printer.reprint' : 'printer.print'),
    icon: Icons.print_outlined,
    variant: AppButtonVariant.outline,
    loading: _busy,
    onPressed: _print,
  );
}

enum PrinterProblemAction { retry, change, allow }

/// Says why the ticket did not come out, with the next step as a big button.
Future<PrinterProblemAction?> showPrinterProblem(
  BuildContext context,
  PrinterProblem problem, {
  bool canChange = true,
}) => showModalBottomSheet<PrinterProblemAction>(
  context: context,
  useRootNavigator: true,
  isScrollControlled: true,
  showDragHandle: true,
  builder: (sheet) {
    final text = Theme.of(sheet).textTheme;
    final refused = problem == PrinterProblem.permission;
    void close([PrinterProblemAction? action]) =>
        Navigator.of(sheet).pop(action);
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(
          AppSpacing.lg,
          0,
          AppSpacing.lg,
          AppSpacing.lg,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              switch (problem) {
                PrinterProblem.permission ||
                PrinterProblem.bluetoothOff => Icons.bluetooth_disabled,
                PrinterProblem.noPaper ||
                PrinterProblem.paperEnded => Icons.receipt_long_outlined,
                _ => Icons.print_disabled_outlined,
              },
              size: 48,
              color: AppColors.warning,
            ),
            const SizedBox(height: AppSpacing.sm),
            Text(
              sheet.tr('printer.error_title'),
              textAlign: TextAlign.center,
              style: text.titleLarge,
            ),
            const SizedBox(height: AppSpacing.sm),
            Text(
              sheet.tr('printer.error_${problem.name}'),
              textAlign: TextAlign.center,
              style: text.bodyLarge,
            ),
            const SizedBox(height: AppSpacing.lg),
            AppButton(
              label: sheet.tr(
                refused
                    ? 'printer.allow'
                    : problem.mayHavePrinted
                    ? 'printer.reprint'
                    : 'common.retry',
              ),
              icon: refused ? Icons.settings_outlined : Icons.refresh,
              onPressed: () => close(
                refused
                    ? PrinterProblemAction.allow
                    : PrinterProblemAction.retry,
              ),
            ),
            if (canChange && problem == PrinterProblem.unreachable) ...[
              const SizedBox(height: AppSpacing.sm),
              AppButton(
                label: sheet.tr('printer.settings'),
                icon: Icons.print_outlined,
                variant: AppButtonVariant.outline,
                onPressed: () => close(PrinterProblemAction.change),
              ),
            ],
            const SizedBox(height: AppSpacing.sm),
            AppButton(
              label: sheet.tr('printer.later'),
              variant: AppButtonVariant.text,
              onPressed: close,
            ),
          ],
        ),
      ),
    );
  },
);
