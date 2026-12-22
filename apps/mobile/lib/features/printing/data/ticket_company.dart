/// Who sells, at the top of every ticket (`GET /tenant/settings`). Without the
/// legal ids (RC, NIF...), the owner's choice: the PDF carries them.
class TicketCompany {
  const TicketCompany({
    required this.name,
    this.address,
    this.phone,
    this.tvaMention,
    this.footer,
  });

  final String name;
  final String? address;
  final String? phone;

  /// Printed when the sale carries no TVA.
  final String? tvaMention;
  final String? footer;

  factory TicketCompany.fromJson(Map<String, dynamic> json) => TicketCompany(
    name: json['raisonSociale'] as String,
    address: json['adresse'] as String?,
    phone: json['telephone'] as String?,
    tvaMention: json['tvaMention'] as String?,
    footer: json['documentFooter'] as String?,
  );

  Map<String, dynamic> toJson() => {
    'raisonSociale': name,
    'adresse': address,
    'telephone': phone,
    'tvaMention': tvaMention,
    'documentFooter': footer,
  };
}
