import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';

import '../../../core/di/dependency_injection.dart';
import '../../../core/helpers/connectivity_services.dart';
import '../../../core/localization/tr.dart';
import '../../../core/router/role_screens.dart';
import '../../../core/router/tab_badges.dart';
import '../../../core/offline/offline_service.dart';
import '../../../core/session/session_cubit.dart';
import '../../../core/models/erp_codes.dart';
import '../../assistant/logic/assistant_status_cubit.dart';
import '../../load_requests/logic/pending_requests_cubit.dart';
import '../../load_requests/ui/on_view.dart';
import '../../offline/ui/offline_strip.dart';
import 'widgets/custom_bottom_navigation.dart';
import 'widgets/no_connection_banner.dart';

/// Shell of the role's tabs: keeps each tab's state alive, shows the
/// offline banner, and shows the floating bottom bar on the tabs' root pages
/// only (`RoleScreens.isTabRoot`): any screen under a tab hides it, so a new
/// sub-screen needs nothing to get this.
class MainScreen extends StatefulWidget {
  const MainScreen({
    super.key,
    required this.role,
    required this.navigationShell,
  });

  /// The role whose shell this is (branches = `RoleScreens.allTabsFor(role)`).
  final String role;
  final StatefulNavigationShell navigationShell;

  @override
  State<MainScreen> createState() => _MainScreenState();
}

class _MainScreenState extends State<MainScreen> {
  late final ConnectivityService _connectivity = getIt<ConnectivityService>();

  /// The assistant button shows its word at rest and only its icon while the
  /// user scrolls (so it covers less of the list); the word comes back a
  /// moment after the scrolling stops.
  bool _fabExpanded = true;
  Timer? _fabTimer;
  static const _fabRestDelay = Duration(milliseconds: 700);

  bool _onScroll(ScrollNotification n) {
    if (n.metrics.axis != Axis.vertical) return false;
    if (n is ScrollStartNotification || n is ScrollUpdateNotification) {
      _fabTimer?.cancel();
      if (_fabExpanded) setState(() => _fabExpanded = false);
    } else if (n is ScrollEndNotification) {
      _fabTimer?.cancel();
      _fabTimer = Timer(_fabRestDelay, () {
        if (mounted) setState(() => _fabExpanded = true);
      });
    }
    return false;
  }

  @override
  void dispose() {
    _fabTimer?.cancel();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    _connectivity.init(
      onReconnect: () {
        if (mounted) setState(() {});
      },
    );
  }

  void _onTab(int branch) {
    widget.navigationShell.goBranch(
      branch,
      // Re-tapping the current tab returns it to its root.
      initialLocation: branch == widget.navigationShell.currentIndex,
    );
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<SessionCubit>().state.user;
    final all = RoleScreens.allTabsFor(widget.role);
    final visible = user == null
        ? const <RoleTab>[]
        : RoleScreens.visibleTabsFor(user);
    // Bottom-bar position ↔ shell branch (hidden tabs keep their branch).
    final branches = [for (final t in visible) all.indexOf(t)];
    final current = branches.indexOf(widget.navigationShell.currentIndex);

    final shell = PopScope(
      // Back on a secondary tab returns to the first tab before leaving.
      canPop: current <= 0,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && branches.isNotEmpty) _onTab(branches.first);
      },
      child: Scaffold(
        extendBody: true,
        resizeToAvoidBottomInset: false,
        body: Stack(
          children: [
            NotificationListener<ScrollNotification>(
              onNotification: _onScroll,
              child: OfflineStrip(child: widget.navigationShell),
            ),
            ValueListenableBuilder<bool>(
              valueListenable: _connectivity.isOffline,
              // The strip says it, with the age of the data, when the mode is on.
              builder: (_, isOffline, _) =>
                  isOffline && OfflineService.activeQueue() == null
                  ? const Positioned(
                      top: 0,
                      left: 0,
                      right: 0,
                      child: NoConnectionBanner(),
                    )
                  : const SizedBox.shrink(),
            ),
            Positioned(
              bottom: 0,
              left: 0,
              right: 0,
              child: visible.length < 2
                  ? const SizedBox.shrink()
                  : _OnTabRoot(
                      role: widget.role,
                      child: ListenableBuilder(
                        listenable: Listenable.merge([
                          for (final t in visible) TabBadges.of(t.path),
                        ]),
                        builder: (context, _) => CustomBottomNavigation(
                          items: [
                            for (final t in visible)
                              NavItem(
                                icon: t.icon,
                                label: context.tr(t.labelKey),
                                badge: TabBadges.of(t.path).value,
                              ),
                          ],
                          currentIndex: current < 0 ? 0 : current,
                          onItemTapped: (i) => _onTab(branches[i]),
                        ),
                      ),
                    ),
            ),
            _AssistantFab(
              role: widget.role,
              // Icon only beside a screen's own button (M-16, M-07).
              expanded:
                  _fabExpanded && !(current >= 0 && visible[current].ownAction),
              besideRound: current >= 0 && visible[current].roundAction,
            ),
          ],
        ),
      ),
    );
    if (widget.role != Role.storekeeper ||
        !getIt.isRegistered<PendingRequestsCubit>()) {
      return shell;
    }
    return OnView(
      shows: (location) => RoleScreens.isTabRoot(widget.role, location),
      onChanged: getIt<PendingRequestsCubit>().barVisible,
      child: shell,
    );
  }
}

/// Shortcut to the assistant on the tab roots: an icon and a word, above the
/// bottom bar on the start side (the end side is for a screen's own action).
/// It hides like the bar on sub-pages, while the keyboard is open, and when
/// the assistant is not available. "Plus" keeps its own entry.
class _AssistantFab extends StatelessWidget {
  const _AssistantFab({
    required this.role,
    required this.expanded,
    this.besideRound = false,
  });

  final String role;

  /// With its word; false while the list scrolls (icon only).
  final bool expanded;

  /// The screen has a round 56 dp button on the end side.
  final bool besideRound;

  /// The margin a Scaffold gives its own floating button.
  static const double _margin = 16;

  /// Up to this width the word would cover a list row (M-04): icon only.
  static const double _narrow = 375;

  /// The word fits beside a round 56 dp button, 8 dp apart.
  static bool _fits(BuildContext context, String label) {
    final theme = Theme.of(context);
    final painter = TextPainter(
      text: TextSpan(
        text: label,
        style:
            theme.floatingActionButtonTheme.extendedTextStyle ??
            theme.textTheme.labelLarge,
      ),
      textDirection: Directionality.of(context),
      textScaler: MediaQuery.textScalerOf(context),
      maxLines: 1,
    )..layout();
    // An extended button: 16 dp start, 24 dp icon, 8 dp gap, word, 20 dp end.
    final width = 16 + 24 + 8 + painter.width + 20;
    painter.dispose();
    final room = MediaQuery.sizeOf(context).width - 2 * _margin - 56 - 8;
    return width <= room;
  }

  @override
  Widget build(BuildContext context) {
    final available = context.select<AssistantStatusCubit, bool>(
      (c) => c.state.available,
    );
    final keyboardOpen = MediaQuery.viewInsetsOf(context).bottom > 0;
    final label = context.tr('assistant.open_fab');
    // The role's "Plus" tab holds the assistant screen (`<more>/assistant`).
    final more = RoleScreens.allTabsFor(role)
        .map((t) => t.path)
        .firstWhere((p) => p.endsWith('/more'), orElse: () => '');
    final open = more.isEmpty ? null : () => context.push('$more/assistant');
    return PositionedDirectional(
      start: _margin,
      // Level with a screen's own end-side button: its Scaffold adds a 16 dp
      // margin on top of the bar clearance the screen pads by.
      bottom:
          MediaQuery.paddingOf(context).bottom +
          CustomBottomNavigation.clearance +
          _margin,
      child: _OnTabRoot(
        role: role,
        hidden: !available || keyboardOpen,
        child: AnimatedSize(
          duration: const Duration(milliseconds: 150),
          alignment: AlignmentDirectional.centerStart,
          child:
              expanded &&
                  MediaQuery.sizeOf(context).width > _narrow &&
                  (!besideRound || _fits(context, label))
              ? FloatingActionButton.extended(
                  heroTag: 'assistant-fab',
                  tooltip: label,
                  onPressed: open,
                  icon: const Icon(Icons.auto_awesome_outlined),
                  label: Text(label),
                )
              : FloatingActionButton(
                  heroTag: 'assistant-fab',
                  tooltip: label,
                  onPressed: open,
                  child: const Icon(Icons.auto_awesome_outlined),
                ),
        ),
      ),
    );
  }
}

/// Shows [child] (the bottom bar) only while the router's top location is a
/// tab root of [role]; elsewhere it slides out and stops taking taps.
class _OnTabRoot extends StatelessWidget {
  const _OnTabRoot({
    required this.role,
    required this.child,
    this.hidden = false,
  });

  final String role;
  final Widget child;

  /// Hides [child] even on a tab root (the assistant button: keyboard open,
  /// assistant not available).
  final bool hidden;

  static const _duration = Duration(milliseconds: 150);

  @override
  Widget build(BuildContext context) {
    final delegate = GoRouter.of(context).routerDelegate;
    return ListenableBuilder(
      listenable: delegate,
      builder: (context, child) {
        // The top state: the last `go` or `push`, query left out.
        final shown =
            !hidden &&
            delegate.currentConfiguration.isNotEmpty &&
            RoleScreens.isTabRoot(role, delegate.state.uri.path);
        return IgnorePointer(
          ignoring: !shown,
          child: ExcludeSemantics(
            excluding: !shown,
            child: AnimatedSlide(
              offset: shown ? Offset.zero : const Offset(0, 1),
              duration: _duration,
              child: AnimatedOpacity(
                opacity: shown ? 1 : 0,
                duration: _duration,
                child: child,
              ),
            ),
          ),
        );
      },
      child: child,
    );
  }
}
