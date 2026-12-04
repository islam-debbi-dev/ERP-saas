import 'package:equatable/equatable.dart';

import '../../../core/models/json_converters.dart';

/// The truck linked to a pré-vendeur (phase 40d) and its driver, the
/// livreur of his commandes.
class LinkedVehicle extends Equatable {
  const LinkedVehicle({required this.id, required this.name, this.driver});

  final String id;
  final String name;
  final UserRef? driver;

  static LinkedVehicle? fromJson(Object? v) {
    if (v == null) return null;
    final j = v as Map<String, dynamic>;
    return LinkedVehicle(
      id: j['id'] as String,
      name: j['name'] as String,
      driver: j['driver'] == null
          ? null
          : UserRef.fromJson(j['driver'] as Map<String, dynamic>),
    );
  }

  @override
  List<Object?> get props => [id, name, driver?.id, driver?.fullName];
}

/// One person of `GET /users/sellers?orderTakers=true`: the lead's sellers
/// and pré-vendeurs (and himself), as the API scopes them.
class TeamMember extends Equatable {
  const TeamMember({
    required this.id,
    required this.fullName,
    required this.role,
    this.linkedVehicle,
  });

  final String id;
  final String fullName;
  final String role;
  final LinkedVehicle? linkedVehicle;

  factory TeamMember.fromJson(Map<String, dynamic> j) => TeamMember(
    id: j['id'] as String,
    fullName: j['fullName'] as String,
    role: j['role'] as String,
    linkedVehicle: LinkedVehicle.fromJson(j['linkedVehicle']),
  );

  @override
  List<Object?> get props => [id, fullName, role, linkedVehicle];
}
