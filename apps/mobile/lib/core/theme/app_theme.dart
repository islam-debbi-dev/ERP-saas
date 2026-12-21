import 'package:flutter/material.dart';

import '../config/app_env.dart';

/// Brand + neutral tokens: one brand colour, its dark twin, and neutrals.
///
/// The brand colour comes from [AppEnv] (`APP_PRIMARY_COLOR` /
/// `APP_SECONDARY_COLOR` in the env file or `--dart-define`); [darkPrimary] and
/// [accentTint] are its fixed companions. Widgets never write a hex colour:
/// they use `Theme.of(context).colorScheme` (brightness-aware) or these tokens.
class AppColors {
  AppColors._();

  /// Brand colour in light mode. Maps to `APP_PRIMARY_COLOR`.
  static Color get primaryColor => AppEnv.primaryColor;

  /// Material secondary colour in light mode. Maps to `APP_SECONDARY_COLOR`.
  static Color get secondaryColor => AppEnv.secondaryColor;

  /// The brand colour for decoration. Not brightness-aware.
  static Color get accent => primaryColor;

  /// The brand colour's twin on dark backgrounds.
  static const Color darkPrimary = Color(0xFF64C3C3);

  /// A soft tint of the brand colour (highlight backgrounds, light mode).
  static const Color accentTint = Color(0xFFE3F6F7);

  // ── Neutral tokens (constants, safe to use in const contexts) ─────────────
  static const Color ink = Color(0xFF0B2425);
  static const Color inkSoft = Color(0xFF3A3A3C);

  static const Color white = Color(0xFFFFFFFF);
  static const Color background = Color(0xFFFFFFFF);
  static const Color surface = Color(0xFFF7F7F7);
  static const Color grouped = Color(0xFFF2F2F7);
  static const Color border = Color(0xFFD1D1D6);
  static const Color divider = Color(0xFFE5E5EA);

  static const Color textPrimary = ink;
  static const Color textSecondary = Color(0xFF6C6C70);
  static const Color textTertiary = Color(0xFF8E8E93);

  static const Color success = Color(0xFF34C759);
  static const Color warning = Color(0xFFFF9500);
  static const Color error = Color(0xFFFF3B30);
  static const Color errorTint = Color(0xFFFFEBEE);
  static const Color successTint = Color(0xFFE8F8EC);
  static const Color info = Color(0xFF0A84FF);

  // Dark mode counterparts.
  static const Color darkBackground = Color(0xFF111111);
  static const Color darkSurface = Color(0xFF1C1C1E);
  static const Color darkElevated = Color(0xFF2C2C2E);
  static const Color darkDivider = Color(0xFF38383A);
  static const Color darkTextSecondary = Color(0xFFAEAEB2);

  /// Deepest page background (privacy / help pages in dark mode).
  static const Color darkDeep = Color(0xFF0D0D0D);

  /// Raised card in dark mode, slightly blue (shimmer cards, dropdowns).
  static const Color darkCard = Color(0xFF171B22);

  // Loading placeholders (shimmer).
  static const Color shimmerBase = Color(0xFFE8E8E8);
  static const Color shimmerBlock = Color(0xFFDDDDDD);
  static const Color shimmerBaseDark = Color(0xFF2A3441);
  static const Color shimmerHighlightDark = Color(0xFF3A4758);
  static const Color shimmerBlockDark = Color(0xFF233041);

  /// Grey veil over an image of something unavailable.
  static const Color desaturate = Color(0x66808080);

  // ── Legacy names kept so existing screens keep compiling ──────────────────
  static const Color threedColor = ink;
  static const Color cardLightColor = surface;
  static const Color cardDarkColor = darkSurface;
  static const Color forthdColor = textTertiary;
  static const Color fifthColor = border;

  /// Light-mode page background.
  static Color get surfaceLight => background;

  /// Dark-mode page background.
  static Color get surfaceDark => darkBackground;

  /// Foreground with enough contrast on [primaryColor].
  static Color get onPrimary =>
      primaryColor.computeLuminance() > 0.5 ? Colors.black : Colors.white;

  /// Foreground with enough contrast on [secondaryColor].
  static Color get onSecondary =>
      secondaryColor.computeLuminance() > 0.5 ? Colors.black : Colors.white;
}
