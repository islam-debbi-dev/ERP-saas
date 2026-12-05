import 'package:decimal/decimal.dart';
import 'package:equatable/equatable.dart';

/// The post / truck pieces of phase 41b as the API sends them
/// (`ObjectiveRowCarrierDto`, `StatsMemberDto.holds`, `DashboardPostTopDto`
/// in `packages/shared/src/schemas`). A field the API does not send (an older
/// API, a person row) is null: the screens then fall back to the person.

Map<String, dynamic>? _obj(Object? v) => v is Map<String, dynamic> ? v : null;

/// A post name in the three languages (`labels` of the API).
class PostLabels extends Equatable {
  const PostLabels({required this.ar, required this.fr, required this.en});

  final String ar;
  final String fr;
  final String en;

  static PostLabels? fromJson(Object? v) {
    final j = _obj(v);
    if (j == null) return null;
    return PostLabels(
      ar: j['ar'] as String? ?? '',
      fr: j['fr'] as String? ?? '',
      en: j['en'] as String? ?? '',
    );
  }

  /// The name in [languageCode]; the French one (the code's own language)
  /// when that language is empty.
  String of(String languageCode) {
    final v = switch (languageCode) {
      'ar' => ar,
      'en' => en,
      _ => fr,
    };
    return v.isNotEmpty ? v : fr;
  }

  @override
  List<Object?> get props => [ar, fr, en];
}

/// `carrierHolderState` of `packages/shared`.
enum PostHolderState { held, vacant, noDriver, none }

/// What a row is about: a truck, a post, or the person (`kind`).
class PostCarrier extends Equatable {
  const PostCarrier({
    required this.kind,
    required this.label,
    this.id,
    this.labels,
    this.holder,
  });

  /// `vehicle`, `post` or `person`.
  final String kind;
  final String? id;

  /// The truck code (else its name) or the post's French name.
  final String label;

  /// Posts only: the name in ar / fr / en.
  final PostLabels? labels;

  /// Who holds or drives it now; null = vacant (a person row has none).
  final String? holder;

  bool get isPerson => kind == 'person';
  bool get isVehicle => kind == 'vehicle';

  /// One rule for "nobody on it", the same as `carrierHolderState` of
  /// `packages/shared` (a shared fixture tests both): a post with no holder is
  /// vacant, a truck with no driver has no driver (a truck is not a post), a
  /// person row has no second line unless it names a holder.
  PostHolderState get holderState {
    if (holder != null && holder!.isNotEmpty) return PostHolderState.held;
    if (isPerson) return PostHolderState.none;
    return isVehicle ? PostHolderState.noDriver : PostHolderState.vacant;
  }

  /// A post with nobody holding it (a truck with no driver is not vacant).
  bool get vacant => holderState == PostHolderState.vacant;

  /// The big line in [languageCode]: the post's name in the app language,
  /// else the code or label of the API.
  String title(String languageCode) => labels?.of(languageCode) ?? label;

  static PostCarrier? fromJson(Object? v) {
    final j = _obj(v);
    if (j == null) return null;
    return PostCarrier(
      kind: j['kind'] as String? ?? 'person',
      id: j['id'] as String?,
      label: j['label'] as String? ?? '',
      labels: PostLabels.fromJson(j['labels']),
      holder: j['holder'] as String?,
    );
  }

  @override
  List<Object?> get props => [kind, id, label, labels, holder];
}

/// One post a person holds now (`holds.posts` of a member page).
class HeldPost extends Equatable {
  const HeldPost({
    required this.id,
    required this.kind,
    required this.label,
    required this.labels,
    this.holder,
  });

  final String id;

  /// `CITY` (superviseur) or `AREA` (chef de zone).
  final String kind;
  final String label;
  final PostLabels labels;
  final String? holder;

  PostCarrier get carrier => PostCarrier(
    kind: 'post',
    id: id,
    label: label,
    labels: labels,
    holder: holder,
  );

  @override
  List<Object?> get props => [id, kind, label, labels, holder];
}

/// `StatsMemberDto.holds`: the posts and the truck he holds now.
class MemberHolds extends Equatable {
  const MemberHolds({this.posts = const [], this.truck});

  static const none = MemberHolds();

  final List<HeldPost> posts;
  final PostCarrier? truck;

  bool get isEmpty => posts.isEmpty && truck == null;

  static MemberHolds fromJson(Object? v) {
    final j = _obj(v);
    if (j == null) return none;
    final truck = _obj(j['truck']);
    return MemberHolds(
      posts: [
        for (final p in (j['posts'] as List<dynamic>? ?? const []))
          if (p is Map<String, dynamic>)
            HeldPost(
              id: p['id'] as String,
              kind: p['kind'] as String? ?? 'CITY',
              label: p['label'] as String? ?? '',
              labels:
                  PostLabels.fromJson(p['labels']) ??
                  PostLabels(
                    ar: p['label'] as String? ?? '',
                    fr: p['label'] as String? ?? '',
                    en: p['label'] as String? ?? '',
                  ),
              holder: p['holder'] as String?,
            ),
      ],
      truck: truck == null
          ? null
          : PostCarrier(
              kind: 'vehicle',
              id: truck['id'] as String?,
              label: truck['label'] as String? ?? '',
              holder: truck['holder'] as String?,
            ),
    );
  }

  @override
  List<Object?> get props => [posts, truck];
}

/// A truck or a post of a home's top list (`DashboardPostTopDto`).
class PostTop extends Equatable {
  const PostTop({
    required this.id,
    required this.label,
    required this.ttc,
    this.holder,
    this.objectif,
    this.percent,
  });

  final String id;
  final String label;
  final String? holder;
  final Decimal ttc;
  final Decimal? objectif;

  /// CA of the month / objectif in %; null without an objectif.
  final Decimal? percent;

  PostCarrier carrier(String kind) =>
      PostCarrier(kind: kind, id: id, label: label, holder: holder);

  static PostTop fromJson(Map<String, dynamic> j) => PostTop(
    id: j['id'] as String,
    label: j['label'] as String? ?? '',
    holder: j['holder'] as String?,
    ttc: Decimal.parse(j['ttc'] as String),
    objectif: j['objectif'] == null
        ? null
        : Decimal.parse(j['objectif'] as String),
    percent: j['percent'] == null
        ? null
        : Decimal.parse(j['percent'] as String),
  );

  @override
  List<Object?> get props => [id, label, holder, ttc, objectif, percent];
}

/// `DashboardDto.top` of a superviseur or chef de zone (phase 41b): trucks
/// for both, supervisor posts for the chef de zone only; no top clients.
class PostTops extends Equatable {
  const PostTops({this.trucks = const [], this.supervisorPosts = const []});

  final List<PostTop> trucks;
  final List<PostTop> supervisorPosts;

  bool get isEmpty => trucks.isEmpty && supervisorPosts.isEmpty;

  static PostTops fromDashboard(Map<String, dynamic> j) {
    final top = _obj(j['top']);
    if (top == null) return const PostTops();
    List<PostTop> list(Object? v) => [
      for (final e in (v as List<dynamic>? ?? const []))
        if (e is Map<String, dynamic>) PostTop.fromJson(e),
    ];
    return PostTops(
      trucks: list(top['trucks']),
      supervisorPosts: list(top['supervisorPosts']),
    );
  }

  @override
  List<Object?> get props => [trucks, supervisorPosts];
}
