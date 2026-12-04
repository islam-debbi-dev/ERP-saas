import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:orvynt_starter/core/router/role_screens.dart';
import 'package:orvynt_starter/core/router/tab_routes.dart';
import 'package:orvynt_starter/features/leads/ui/area_team_screen.dart';
import 'package:orvynt_starter/features/leads/ui/lead_home_screen.dart';

/// Phase 40g task 04: the Accueil and Equipe tabs of the leads are their
/// screens (no placeholder left), with the member page and the short client
/// list under them.
RoleTab _tab(String path) =>
    RoleTab(path: path, labelKey: 'tabs.home', icon: Icons.home);

List<String> _subPaths(String tab) => [
  for (final r in tabSubRoutes(_tab(tab))) (r as GoRoute).path,
];

void main() {
  test('superviseur Accueil: the lead home, member page, short list', () {
    expect(tabPage(_tab('/supervisor/home')), isA<LeadHomeScreen>());
    expect(
      _subPaths('/supervisor/home'),
      containsAll(['member/:userId', 'clients-without-commune']),
    );
  });

  test('chef de zone Accueil and Equipe', () {
    expect(tabPage(_tab('/area/home')), isA<LeadHomeScreen>());
    expect(_subPaths('/area/home'), contains('member/:userId'));
    expect(tabPage(_tab('/area/team')), isA<AreaTeamScreen>());
    expect(_subPaths('/area/team'), contains(':userId'));
  });
}
