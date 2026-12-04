import 'package:equatable/equatable.dart';

/// One person of `GET /users/team` (phase 14): the lead himself at the root,
/// everyone under him in `members`, as the API builds the tree.
class TeamNode extends Equatable {
  const TeamNode({
    required this.id,
    required this.fullName,
    required this.role,
    this.active = true,
    this.members = const [],
  });

  final String id;
  final String fullName;
  final String role;
  final bool active;
  final List<TeamNode> members;

  factory TeamNode.fromJson(Map<String, dynamic> j) => TeamNode(
    id: j['id'] as String,
    fullName: j['fullName'] as String,
    role: j['role'] as String,
    active: j['active'] as bool? ?? true,
    members: [
      for (final m in (j['members'] as List<dynamic>? ?? const []))
        TeamNode.fromJson(m as Map<String, dynamic>),
    ],
  );

  @override
  List<Object?> get props => [id, fullName, role, active, members];
}

/// A client with no commune yet (`GET /clients/without-commune`, phase 40b).
class NoCommuneClient extends Equatable {
  const NoCommuneClient({
    required this.id,
    required this.code,
    required this.name,
    this.phone,
  });

  final String id;
  final String code;
  final String name;
  final String? phone;

  factory NoCommuneClient.fromJson(Map<String, dynamic> j) => NoCommuneClient(
    id: j['id'] as String,
    code: j['code'] as String,
    name: j['name'] as String,
    phone: j['phone'] as String?,
  );

  @override
  List<Object?> get props => [id, code, name, phone];
}

/// A page of [NoCommuneClient] with the API's total.
class NoCommunePage extends Equatable {
  const NoCommunePage({
    required this.total,
    required this.items,
    this.nextCursor,
  });

  final int total;
  final List<NoCommuneClient> items;
  final String? nextCursor;

  factory NoCommunePage.fromJson(Map<String, dynamic> j) => NoCommunePage(
    total: j['total'] as int,
    items: [
      for (final c in (j['items'] as List<dynamic>? ?? const []))
        NoCommuneClient.fromJson(c as Map<String, dynamic>),
    ],
    nextCursor: j['nextCursor'] as String?,
  );

  @override
  List<Object?> get props => [total, items, nextCursor];
}
