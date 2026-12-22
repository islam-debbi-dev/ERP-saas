import 'package:flutter/material.dart';

import '../design/design.dart';
import 'pdf_share.dart';

/// A button that downloads and shares a PDF ([sharePdf]). The download can
/// take many seconds: meanwhile it shows a loader and takes no tap (M-18).
class PdfShareButton extends StatefulWidget {
  const PdfShareButton({
    super.key,
    required this.label,
    required this.path,
    required this.fileName,
    this.variant = AppButtonVariant.outline,
    this.enabled = true,
  });

  final String label;
  final String path;
  final String fileName;
  final AppButtonVariant variant;
  final bool enabled;

  @override
  State<PdfShareButton> createState() => _PdfShareButtonState();
}

class _PdfShareButtonState extends State<PdfShareButton> {
  bool _sharing = false;

  Future<void> _share() async {
    if (_sharing) return;
    setState(() => _sharing = true);
    try {
      await sharePdf(context, path: widget.path, fileName: widget.fileName);
    } finally {
      if (mounted) setState(() => _sharing = false);
    }
  }

  @override
  Widget build(BuildContext context) => AppButton(
    label: widget.label,
    icon: Icons.picture_as_pdf_outlined,
    variant: widget.variant,
    loading: _sharing,
    onPressed: widget.enabled ? _share : null,
  );
}
