import 'package:flutter/material.dart';

import '../../../../core/components/logo/debvora_logo.dart';
import '../../../../core/design/design.dart';

/// Shared layout of the auth screens: mark, title, subtitle, content, footer,
/// and an optional [bottom] pinned to the end of the page.
class AuthScaffold extends StatelessWidget {
  const AuthScaffold({
    super.key,
    required this.title,
    required this.subtitle,
    required this.child,
    this.footer,
    this.bottom,
    this.showBack = true,
  });

  final String title;
  final String subtitle;
  final Widget child;
  final Widget? footer;
  final Widget? bottom;
  final bool showBack;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final still = MediaQuery.disableAnimationsOf(context);
    return Scaffold(
      appBar: showBack ? AppBar() : null,
      body: SafeArea(
        // One fade and a small slide when the screen opens.
        child: TweenAnimationBuilder<double>(
          tween: Tween(begin: 0, end: 1),
          duration: still ? Duration.zero : const Duration(milliseconds: 200),
          curve: Curves.easeOut,
          builder: (context, t, child) => Opacity(
            opacity: t,
            child: Transform.translate(
              offset: Offset(0, 12 * (1 - t)),
              child: child,
            ),
          ),
          child: CustomScrollView(
            slivers: [
              SliverFillRemaining(
                hasScrollBody: false,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(
                    AppSpacing.screenH,
                    AppSpacing.lg,
                    AppSpacing.screenH,
                    AppSpacing.md,
                  ),
                  child: Column(
                    children: [
                      Expanded(
                        child: Center(
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 440),
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                const Center(child: DebvoraMark(size: 72)),
                                const SizedBox(height: AppSpacing.lg),
                                Text(
                                  title,
                                  style: text.headlineLarge?.copyWith(
                                    fontSize: 32,
                                    fontWeight: FontWeight.w800,
                                  ),
                                  textAlign: TextAlign.center,
                                ),
                                const SizedBox(height: AppSpacing.sm),
                                Text(
                                  subtitle,
                                  textAlign: TextAlign.center,
                                  style: text.bodyMedium?.copyWith(
                                    fontSize: 15,
                                    color: context.textMuted,
                                  ),
                                ),
                                const SizedBox(height: AppSpacing.xl),
                                child,
                                if (footer != null) ...[
                                  const SizedBox(height: AppSpacing.lg),
                                  footer!,
                                ],
                              ],
                            ),
                          ),
                        ),
                      ),
                      if (bottom != null) ...[
                        const SizedBox(height: AppSpacing.lg),
                        bottom!,
                      ],
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
