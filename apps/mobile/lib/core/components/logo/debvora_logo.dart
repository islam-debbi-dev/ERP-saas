import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../../config/app_env.dart';

/// The Debvora mark (`assets/brand/debvora-mark.svg`), tinted: the brand colour
/// on light backgrounds, white on dark ones, or [color].
class DebvoraMark extends StatelessWidget {
  const DebvoraMark({super.key, this.size = 64, this.color});

  static const String asset = 'assets/brand/debvora-mark.svg';

  final double size;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tint =
        color ??
        (theme.brightness == Brightness.dark
            ? Colors.white
            : theme.colorScheme.primary);
    return SvgPicture.asset(
      asset,
      width: size,
      height: size,
      colorFilter: ColorFilter.mode(tint, BlendMode.srcIn),
    );
  }
}

/// Mark + app name, stacked. [size] is the mark size; the name scales with it.
class DebvoraWordmark extends StatelessWidget {
  const DebvoraWordmark({super.key, this.size = 96});

  final double size;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: AppEnv.appName,
      child: ExcludeSemantics(
        // Never overflows a small box: scales the whole mark down to fit.
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DebvoraMark(size: size),
              SizedBox(height: size * 0.16),
              DebvoraName(
                fontSize: size * 0.3,
                color: Theme.of(context).colorScheme.onSurface,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The app name in the logo's type.
class DebvoraName extends StatelessWidget {
  const DebvoraName({super.key, required this.fontSize, required this.color});

  final double fontSize;
  final Color color;

  @override
  Widget build(BuildContext context) => Text(
    AppEnv.appName,
    textDirection: TextDirection.ltr,
    style: TextStyle(
      fontFamily: 'Almarai',
      fontWeight: FontWeight.w800,
      fontSize: fontSize,
      letterSpacing: 0.5,
      color: color,
    ),
  );
}

/// The wordmark with a short fade + scale entrance.
/// Skipped when the OS asks for reduced motion.
class AnimatedBrandLogo extends StatelessWidget {
  const AnimatedBrandLogo({
    super.key,
    this.size = 96,
    this.duration = const Duration(milliseconds: 700),
  });

  final double size;
  final Duration duration;

  @override
  Widget build(BuildContext context) {
    final mark = DebvoraWordmark(size: size);
    if (MediaQuery.disableAnimationsOf(context)) return mark;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: duration,
      curve: Curves.easeOutBack,
      builder: (context, t, child) => Opacity(
        opacity: t.clamp(0.0, 1.0),
        child: Transform.scale(scale: 0.85 + 0.15 * t, child: child),
      ),
      child: mark,
    );
  }
}

/// Loading indicator: a spinner ring.
class BrandLoader extends StatelessWidget {
  const BrandLoader({
    super.key,
    this.size = 64,
    this.color,
    this.trackColor,
    this.shadow = true,
  });

  final double size;

  /// Ring colour; the theme's primary colour by default.
  final Color? color;

  /// The unfilled ring; a faint tint of the text colour by default.
  final Color? trackColor;

  /// Soft ground shadow under the loader (off inside buttons).
  final bool shadow;

  @override
  Widget build(BuildContext context) {
    final onSurface = Theme.of(context).colorScheme.onSurface;
    final ring = color ?? Theme.of(context).colorScheme.primary;
    final still = MediaQuery.disableAnimationsOf(context);
    return RepaintBoundary(
      child: SizedBox.square(
        dimension: size,
        child: DecoratedBox(
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            boxShadow: shadow
                ? [
                    BoxShadow(
                      color: onSurface.withValues(alpha: 0.08),
                      blurRadius: size * 0.2,
                      offset: Offset(0, size * 0.08),
                    ),
                  ]
                : null,
          ),
          child: CircularProgressIndicator(
            value: still ? 0.75 : null,
            strokeWidth: (size * 0.09).clamp(2.0, 6.0),
            color: ring,
            backgroundColor: trackColor ?? onSurface.withValues(alpha: 0.12),
            semanticsLabel: AppEnv.appName,
          ),
        ),
      ),
    );
  }
}

/// Shown while a network image loads or when it fails: a faint image icon
/// pulsing on the field colour. Still when the OS asks for reduced motion.
class ImagePlaceholder extends StatefulWidget {
  const ImagePlaceholder({super.key, required this.background});

  final Color background;

  @override
  State<ImagePlaceholder> createState() => _ImagePlaceholderState();
}

class _ImagePlaceholderState extends State<ImagePlaceholder>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
    lowerBound: 0.35,
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _controller
        ..stop()
        ..value = 0.7;
    } else if (!_controller.isAnimating) {
      _controller.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final mark = Theme.of(
      context,
    ).colorScheme.onSurface.withValues(alpha: 0.10);
    return ColoredBox(
      color: widget.background,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final side = constraints.biggest.shortestSide;
          final size = (side.isFinite ? side * 0.38 : 40.0).clamp(16.0, 72.0);
          return Center(
            child: FadeTransition(
              opacity: _controller,
              child: Icon(Icons.image_outlined, size: size, color: mark),
            ),
          );
        },
      ),
    );
  }
}
