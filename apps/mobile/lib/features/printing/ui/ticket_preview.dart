import 'dart:async';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/printing/ticket_raster.dart';
import '../../../core/session/session_cubit.dart';
import '../data/ticket_document.dart';
import '../data/ticket_print_service.dart';

/// [document] on screen, dot for dot what the printer receives.
class TicketPreview extends StatefulWidget {
  const TicketPreview({super.key, required this.document});

  final TicketDocument document;

  @override
  State<TicketPreview> createState() => _TicketPreviewState();
}

class _TicketPreviewState extends State<TicketPreview> {
  List<ui.Image> _images = const [];

  @override
  void initState() {
    super.initState();
    _render();
  }

  @override
  void dispose() {
    for (final i in _images) {
      i.dispose();
    }
    super.dispose();
  }

  Future<void> _render() async {
    final user = context.read<SessionCubit>().state.user;
    if (user == null) return;
    final bands = await getIt<TicketPrintService>().render(
      widget.document,
      tenantId: user.tenantId,
      tenantName: user.tenantName,
    );
    final images = [for (final b in bands) await _image(b)];
    if (!mounted) {
      for (final i in images) {
        i.dispose();
      }
      return;
    }
    setState(() => _images = images);
  }

  static Future<ui.Image> _image(TicketBand band) {
    final width = band.widthBytes * 8;
    final pixels = Uint32List(width * band.height);
    for (var i = 0; i < pixels.length; i++) {
      final black = band.bits[i >> 3] & (0x80 >> (i & 7)) != 0;
      pixels[i] = black ? 0xFF000000 : 0xFFFFFFFF;
    }
    final done = Completer<ui.Image>();
    ui.decodeImageFromPixels(
      pixels.buffer.asUint8List(),
      width,
      band.height,
      ui.PixelFormat.rgba8888,
      done.complete,
    );
    return done.future;
  }

  @override
  Widget build(BuildContext context) {
    if (_images.isEmpty) {
      return const SizedBox(height: 160, child: AppLoader());
    }
    return Container(
      // Paper is white in dark mode too.
      color: Colors.white,
      padding: const EdgeInsets.all(AppSpacing.md),
      child: Column(
        children: [
          for (final i in _images)
            AspectRatio(
              aspectRatio: i.width / i.height,
              child: RawImage(
                image: i,
                fit: BoxFit.fill,
                filterQuality: FilterQuality.medium,
              ),
            ),
        ],
      ),
    );
  }
}
