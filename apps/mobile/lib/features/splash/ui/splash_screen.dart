import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/design/app_theme_builder.dart';
import '../../../core/components/logo/debvora_logo.dart';
import '../../../core/config/app_env.dart';
import '../../../core/router/routes.dart';
import '../../../core/session/session_cubit.dart';
import '../../../core/theme/app_theme.dart';

// --- SPLASH SCREEN ---
class LogoSplashScreen extends StatefulWidget {
  const LogoSplashScreen({super.key});

  @override
  State<LogoSplashScreen> createState() => _LogoSplashScreenState();
}

class _LogoSplashScreenState extends State<LogoSplashScreen>
    with SingleTickerProviderStateMixin {
  late AnimationController _controller;

  /// Same as the native splash image, so the mark does not jump.
  static const double _markSize = 120;

  /// Room for the name; mirrored above the mark to keep the mark centred.
  static const double _nameBox = 64;

  // The mark is already on screen (native splash): only the name fades in,
  // then both leave with a zoom at the end of the 3 s sequence.
  late Animation<double> _nameOpacity;
  late Animation<double> _exitScale;
  late Animation<double> _exitOpacity;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 3),
    );

    _nameOpacity = CurvedAnimation(
      parent: _controller,
      curve: const Interval(0.0, 0.2, curve: Curves.easeOut),
    );
    // Exit: the logo zooms in and fades out (2.55s to 3.0s).
    _exitScale = Tween<double>(begin: 1.0, end: 1.5).animate(
      CurvedAnimation(
        parent: _controller,
        curve: const Interval(0.85, 1.0, curve: Curves.easeInBack),
      ),
    );
    _exitOpacity = Tween<double>(begin: 1.0, end: 0.0).animate(
      CurvedAnimation(
        parent: _controller,
        curve: const Interval(0.85, 1.0, curve: Curves.easeOut),
      ),
    );

    // Validate the stored session (`GET /auth/me`) while the logo plays,
    // then leave once both are done.
    final session = context.read<SessionCubit>();
    final restored = session.restore();
    _controller.addStatusListener((status) async {
      if (status != AnimationStatus.completed) return;
      await restored;
      if (!mounted) return;
      context.go(Routes.home);
    });

    // Start the splash sequence
    _controller.forward();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.disableAnimationsOf(context);
    final logo = Semantics(
      label: AppEnv.appName,
      excludeSemantics: true,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const SizedBox(height: _nameBox),
          const DebvoraMark(size: _markSize, color: AppColors.white),
          SizedBox(
            height: _nameBox,
            child: FadeTransition(
              opacity: still ? kAlwaysCompleteAnimation : _nameOpacity,
              child: const Center(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: DebvoraName(fontSize: 32, color: AppColors.white),
                ),
              ),
            ),
          ),
        ],
      ),
    );

    return AnnotatedRegion<SystemUiOverlayStyle>(
      // The splash is the brand colour in both themes.
      value: systemOverlay(
        Brightness.dark,
        navigationBar: AppColors.primaryColor,
      ),
      child: Scaffold(
        backgroundColor: AppColors.primaryColor,
        body: Center(
          child: still
              ? logo
              : AnimatedBuilder(
                  animation: _controller,
                  builder: (context, child) => Opacity(
                    opacity: _exitOpacity.value,
                    child: Transform.scale(
                      scale: _exitScale.value,
                      child: child,
                    ),
                  ),
                  child: logo,
                ),
        ),
      ),
    );
  }
}
