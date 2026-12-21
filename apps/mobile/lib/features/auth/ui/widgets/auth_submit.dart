import 'package:flutter/material.dart';

import '../../../../core/design/design.dart';
import 'form_error_banner.dart';

/// Under the field card: the error of the last request (if any), then the
/// submit button, disabled while one of [fields] is empty.
class AuthSubmit extends StatelessWidget {
  const AuthSubmit({
    super.key,
    required this.fields,
    required this.label,
    required this.loading,
    required this.onPressed,
    this.error,
  });

  final List<TextEditingController> fields;
  final String label;
  final bool loading;
  final VoidCallback onPressed;
  final String? error;

  static bool filled(List<TextEditingController> fields) =>
      fields.every((c) => c.text.isNotEmpty);

  /// Room a password field keeps under itself above the keyboard, so the
  /// button stays visible: [rowsBelow] further rows, the error, the button.
  static EdgeInsets scrollPadding({required bool error, int rowsBelow = 0}) =>
      EdgeInsets.fromLTRB(20, 20, 20, 100 + rowsBelow * 57 + (error ? 100 : 0));

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.disableAnimationsOf(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AnimatedSwitcher(
          duration: still ? Duration.zero : const Duration(milliseconds: 200),
          child: error == null
              ? const SizedBox(width: double.infinity)
              : Padding(
                  key: ValueKey(error),
                  padding: const EdgeInsets.only(top: AppSpacing.md),
                  child: FormErrorBanner(message: error!),
                ),
        ),
        const SizedBox(height: AppSpacing.lg),
        ListenableBuilder(
          listenable: Listenable.merge(fields),
          builder: (context, _) => AppButton(
            label: label,
            loading: loading,
            onPressed: filled(fields) ? onPressed : null,
          ),
        ),
      ],
    );
  }
}
