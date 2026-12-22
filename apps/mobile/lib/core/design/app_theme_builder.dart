import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../theme/app_theme.dart';
import 'app_spacing.dart';
import 'app_text_styles.dart';

/// Builds the single Material theme for the app, in light or dark.
///
/// Every component theme is set here once so screens never have to restyle
/// buttons, inputs, cards, dialogs, etc. on their own.
ThemeData buildAppTheme(Brightness brightness) {
  final bool dark = brightness == Brightness.dark;

  final Color action = dark ? AppColors.darkPrimary : AppColors.primaryColor;
  final Color onAction = dark ? AppColors.ink : AppColors.onPrimary;
  final Color bg = dark ? AppColors.darkBackground : AppColors.background;
  final Color surface = dark ? AppColors.darkSurface : AppColors.surface;
  final Color elevated = dark ? AppColors.darkElevated : AppColors.white;
  final Color text = dark ? Colors.white : AppColors.textPrimary;
  final Color muted = dark
      ? AppColors.darkTextSecondary
      : AppColors.textSecondary;
  final Color line = dark ? AppColors.darkDivider : AppColors.divider;
  final Color outline = dark ? AppColors.darkDivider : AppColors.border;

  final ColorScheme scheme = ColorScheme(
    brightness: brightness,
    primary: action,
    onPrimary: onAction,
    primaryContainer: dark ? AppColors.darkElevated : AppColors.accentTint,
    onPrimaryContainer: text,
    secondary: dark ? AppColors.darkPrimary : AppColors.secondaryColor,
    onSecondary: dark ? AppColors.ink : AppColors.onSecondary,
    secondaryContainer: dark ? AppColors.darkElevated : AppColors.accentTint,
    onSecondaryContainer: text,
    error: AppColors.error,
    onError: Colors.white,
    surface: bg,
    onSurface: text,
    onSurfaceVariant: muted,
    outline: outline,
    outlineVariant: line,
    surfaceContainerLowest: bg,
    surfaceContainerLow: surface,
    surfaceContainer: surface,
    surfaceContainerHigh: elevated,
    surfaceContainerHighest: elevated,
    shadow: Colors.black,
    scrim: Colors.black,
    inverseSurface: dark ? Colors.white : AppColors.ink,
    onInverseSurface: dark ? AppColors.ink : Colors.white,
    inversePrimary: AppColors.darkPrimary,
  );

  final TextTheme textTheme = AppTextStyles.textTheme(
    primary: text,
    muted: muted,
  );

  final RoundedRectangleBorder buttonShape = RoundedRectangleBorder(
    borderRadius: AppRadius.mdAll,
  );
  const Size buttonMin = Size(64, AppSpacing.minTouch);

  OutlineInputBorder inputBorder(Color color, [double width = 1]) =>
      OutlineInputBorder(
        borderRadius: AppRadius.mdAll,
        borderSide: BorderSide(color: color, width: width),
      );

  return ThemeData(
    useMaterial3: true,
    brightness: brightness,
    colorScheme: scheme,
    fontFamily: AppTextStyles.fontFamily,
    textTheme: textTheme,
    primaryColor: action,
    scaffoldBackgroundColor: bg,
    canvasColor: bg,
    cardColor: surface,
    dividerColor: line,
    disabledColor: dark ? AppColors.darkDivider : AppColors.border,
    shadowColor: Colors.black.withValues(alpha: 0.12),
    splashFactory: InkRipple.splashFactory,
    visualDensity: VisualDensity.standard,
    materialTapTargetSize: MaterialTapTargetSize.padded,
    iconTheme: IconThemeData(color: text),
    dividerTheme: DividerThemeData(color: line, thickness: 1, space: 1),
    textSelectionTheme: TextSelectionThemeData(
      cursorColor: action,
      selectionColor: action.withValues(alpha: 0.25),
      selectionHandleColor: action,
    ),
    pageTransitionsTheme: const PageTransitionsTheme(
      builders: {
        TargetPlatform.android: CupertinoPageTransitionsBuilder(),
        TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
      },
    ),
    appBarTheme: AppBarTheme(
      backgroundColor: bg,
      foregroundColor: text,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: true,
      titleTextStyle: textTheme.headlineMedium,
      iconTheme: IconThemeData(color: text),
      systemOverlayStyle: systemOverlay(brightness, navigationBar: bg),
    ),
    elevatedButtonTheme: ElevatedButtonThemeData(
      style: ElevatedButton.styleFrom(
        backgroundColor: action,
        foregroundColor: onAction,
        disabledBackgroundColor: line,
        disabledForegroundColor: muted,
        elevation: 0,
        minimumSize: buttonMin,
        shape: buttonShape,
        textStyle: AppTextStyles.button,
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: action,
        foregroundColor: onAction,
        disabledBackgroundColor: line,
        disabledForegroundColor: muted,
        minimumSize: buttonMin,
        shape: buttonShape,
        textStyle: AppTextStyles.button,
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: text,
        side: BorderSide(color: outline),
        minimumSize: buttonMin,
        shape: buttonShape,
        textStyle: AppTextStyles.button,
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: action,
        shape: buttonShape,
        textStyle: AppTextStyles.label,
      ),
    ),
    iconButtonTheme: IconButtonThemeData(
      style: IconButton.styleFrom(foregroundColor: text),
    ),
    floatingActionButtonTheme: FloatingActionButtonThemeData(
      backgroundColor: action,
      foregroundColor: onAction,
      elevation: 2,
      // A pill: a plain (square) FAB stays a circle, an extended one (icon
      // and word) is not squeezed into a disc with its word hanging out.
      shape: const StadiumBorder(),
    ),
    // Deliberately minimal: many fields in the app draw their own container
    // and set `border: InputBorder.none`. Theme-level fill / enabled / focused
    // borders would override those, so only text styles and the default
    // outline shape live here. Material 3 already paints that default outline
    // in `colorScheme.primary` when focused.
    inputDecorationTheme: InputDecorationTheme(
      hintStyle: AppTextStyles.body.copyWith(color: muted),
      labelStyle: AppTextStyles.body.copyWith(color: muted),
      errorStyle: AppTextStyles.caption.copyWith(color: AppColors.error),
      prefixIconColor: muted,
      suffixIconColor: muted,
      border: inputBorder(outline),
    ),
    cardTheme: CardThemeData(
      color: surface,
      elevation: 0,
      margin: EdgeInsets.zero,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: AppRadius.lgAll),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: surface,
      selectedColor: action,
      disabledColor: line,
      side: BorderSide.none,
      // Filter chips read `labelStyle` when selected, choice chips the
      // secondary one: both must end up onPrimary on the selected fill.
      labelStyle: AppTextStyles.label.copyWith(
        color: WidgetStateColor.resolveWith(
          (states) => states.contains(WidgetState.selected) ? onAction : text,
        ),
      ),
      checkmarkColor: onAction,
      secondaryLabelStyle: AppTextStyles.label.copyWith(color: onAction),
      shape: const StadiumBorder(),
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.sm,
        vertical: AppSpacing.xs,
      ),
    ),
    listTileTheme: ListTileThemeData(
      iconColor: text,
      textColor: text,
      contentPadding: const EdgeInsets.symmetric(horizontal: AppSpacing.lg),
      shape: RoundedRectangleBorder(borderRadius: AppRadius.mdAll),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: elevated,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      shape: RoundedRectangleBorder(borderRadius: AppRadius.xlAll),
      titleTextStyle: textTheme.headlineMedium,
      contentTextStyle: textTheme.bodyMedium,
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: elevated,
      surfaceTintColor: Colors.transparent,
      modalBackgroundColor: elevated,
      showDragHandle: true,
      dragHandleColor: outline,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.xl)),
      ),
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: AppColors.ink,
      contentTextStyle: AppTextStyles.body.copyWith(color: Colors.white),
      shape: RoundedRectangleBorder(borderRadius: AppRadius.mdAll),
    ),
    tabBarTheme: TabBarThemeData(
      labelColor: action,
      unselectedLabelColor: muted,
      indicatorColor: action,
      dividerColor: line,
      labelStyle: AppTextStyles.label,
      unselectedLabelStyle: AppTextStyles.label,
    ),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStateProperty.resolveWith(
        (states) =>
            states.contains(WidgetState.selected) ? onAction : Colors.white,
      ),
      trackColor: WidgetStateProperty.resolveWith(
        (states) => states.contains(WidgetState.selected) ? action : outline,
      ),
      trackOutlineColor: WidgetStateProperty.all(Colors.transparent),
    ),
    checkboxTheme: CheckboxThemeData(
      fillColor: WidgetStateProperty.resolveWith(
        (states) => states.contains(WidgetState.selected) ? action : null,
      ),
      checkColor: WidgetStateProperty.all(onAction),
      shape: RoundedRectangleBorder(borderRadius: AppRadius.smAll),
    ),
    radioTheme: RadioThemeData(
      fillColor: WidgetStateProperty.resolveWith(
        (states) => states.contains(WidgetState.selected) ? action : outline,
      ),
    ),
    progressIndicatorTheme: ProgressIndicatorThemeData(
      color: action,
      linearTrackColor: line,
      circularTrackColor: line,
    ),
    popupMenuTheme: PopupMenuThemeData(
      color: elevated,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: AppRadius.mdAll),
    ),
    dropdownMenuTheme: DropdownMenuThemeData(
      menuStyle: MenuStyle(
        backgroundColor: WidgetStateProperty.all(elevated),
        surfaceTintColor: WidgetStateProperty.all(Colors.transparent),
      ),
    ),
    scrollbarTheme: ScrollbarThemeData(
      radius: const Radius.circular(AppRadius.pill),
      thumbColor: WidgetStateProperty.all(outline),
    ),
  );
}

/// The system bars over a screen of [brightness] whose bottom is
/// [navigationBar]: without the navigation part Android keeps a light strip
/// under a dark screen (M-02).
SystemUiOverlayStyle systemOverlay(
  Brightness brightness, {
  required Color navigationBar,
}) {
  final icons = brightness == Brightness.dark
      ? Brightness.light
      : Brightness.dark;
  return SystemUiOverlayStyle(
    statusBarColor: Colors.transparent,
    statusBarIconBrightness: icons,
    // iOS names the bar's own brightness, not the icons'.
    statusBarBrightness: brightness,
    systemNavigationBarColor: navigationBar,
    systemNavigationBarDividerColor: navigationBar,
    systemNavigationBarIconBrightness: icons,
    systemNavigationBarContrastEnforced: false,
  );
}
