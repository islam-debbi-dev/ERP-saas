# Dossier technique Debvora : inaltérabilité des données

Ce document décrit comment le logiciel garantit que les documents validés ne peuvent plus être modifiés. Il grandit à chaque étape de la phase 45 (dates, annulations, journal fiscal, archivage). Il est destiné à être remis à l'administration fiscale sur demande (art. 51 sexies CPF).

## Verrouillage en base

Le verrouillage est fait par la base de données PostgreSQL elle-même, avec des déclencheurs (triggers) PL/pgSQL, et non par le code de l'application. Une erreur de programme, un script de reprise de données ou une personne qui disposerait des identifiants de l'application ne peut donc pas modifier ni supprimer un document validé.

Règles communes :

- Chaque refus lève une exception avec le code SQLSTATE `FL001` et un message qui commence par `Fiscal lock:` et nomme la table, l'opération et le numéro du document. L'API traduit cette erreur en réponse HTTP 409, code `DOCUMENT_LOCKED`.
- Aucun paramètre de session, aucune variable ni aucun drapeau ne désactive un déclencheur. Seul le propriétaire de la table (compte de migration, jamais utilisé par l'application en production) peut les désactiver, et cette action est visible dans les journaux de la base.
- Les listes de colonnes autorisées sont écrites sous la forme « la ligne avant, privée des colonnes autorisées, doit être identique à la ligne après, privée des mêmes colonnes » (`to_jsonb(OLD) - autorisées` comparé à `to_jsonb(NEW) - autorisées`). Une colonne ajoutée plus tard est donc verrouillée par défaut : pour l'autoriser, il faut une nouvelle migration qui le décide explicitement.
- Les déclencheurs s'appliquent aussi au propriétaire de la table (test automatique « verrouillé par défaut »).

### Table `sales` (ventes : BL, factures, ventes comptoir)

Déclencheur `sales_fiscal_lock`, avant `UPDATE` ou `DELETE`, fonction `sales_fiscal_lock()`.

- `DELETE` : refusé sauf si la vente est au statut `DRAFT` (brouillon, sans numéro).
- `UPDATE` d'un brouillon (`DRAFT`) : libre (édition, validation, abandon).
- `UPDATE` d'une vente `VALIDATED` : refusé si une colonne autre que celles de la liste ci-dessous change.
  - `status`, `cancelReason`, `cancelledAt`, `cancelledBy` : le seul changement de statut permis est `VALIDATED` vers `CANCELLED`, et les trois colonnes d'annulation passent ensemble de vide à renseigné. Ces trois colonnes ne peuvent pas changer sans annulation.
  - `invoiceId` : rattachement d'un BL à une facture, et détachement quand la facture est annulée.
  - `sellerId`, `supervisorId`, `areaManagerId`, `supervisorZoneId`, `areaZoneId`, `teamFrozenAt` : changement de vendeur et de son équipe (donnée commerciale, sans effet fiscal).
  - `warehouseId` : seulement de vide à renseigné (anciennes lignes, reprise de données). Une valeur déjà renseignée ne change plus.
  - `fiscalHash` : empreinte de la ligne du journal fiscal (voir « Journal fiscal chaîné »), seulement de vide à renseigné, une fois. Une valeur déjà renseignée ne change plus et ne revient jamais à vide.
  - `version`, `updatedAt` : compteurs techniques.
- `UPDATE` d'une vente `CANCELLED` : refusé, sauf une écriture qui ne change que `version` et `updatedAt`.
- Ne sont donc jamais modifiables après validation : numéro, date du document, client, instantané du client, type, totaux HT, TVA, TTC, timbre, montant payé, mode de paiement, dates et auteur de validation.

### Table `sale_lines` (lignes de vente)

Déclencheur `sale_lines_fiscal_lock`, avant `INSERT`, `UPDATE` ou `DELETE`, fonction `sale_lines_fiscal_lock()`.

- Toute écriture est refusée quand la vente parente n'est pas au statut `DRAFT` (validée ou annulée). Pour un `UPDATE` qui déplacerait une ligne vers une autre vente, les deux ventes (ancienne et nouvelle) doivent être des brouillons.
- Une vente parente introuvable est un refus.
- La fonction lit le statut de la vente parente avec `SECURITY DEFINER` et un `search_path` fixé (`pg_catalog, public`) : le contrôle de sécurité par ligne (RLS) du locataire ne peut pas cacher la vente et donc ouvrir une brèche. La fonction ne lit qu'une ligne de `sales` et ne modifie rien.
- Une facture créée à partir de BL est d'abord insérée en brouillon, ses lignes sont ajoutées, puis elle passe à `VALIDATED`, dans la même transaction et avec le numéro déjà attribué.

### Tables `sale_returns` et `sale_return_lines` (avoirs et leurs lignes)

Déclencheurs `sale_returns_no_update_delete` et `sale_return_lines_no_update_delete`, avant `UPDATE` ou `DELETE`, fonction `sale_returns_append_only()`.

- Tables en ajout seul : toute modification et toute suppression sont refusées, sans exception. Une erreur sur un avoir se corrige par un autre document.
- La colonne `fiscalHash` d'un avoir est écrite par l'`INSERT`. Un avoir créé avant l'étape F3 la garde vide (la table est en ajout seul, on ne la complète pas) : son empreinte se lit alors dans sa ligne du journal fiscal, qui est la source.
- Le même interdit existe aussi dans la couche applicative (liste des modèles en ajout seul).

### Table `payments` (versements)

Déclencheur `payments_fiscal_lock`, avant `UPDATE` ou `DELETE`, fonction `payments_fiscal_lock()`.

- `DELETE` : toujours refusé.
- `UPDATE` : refusé si une colonne autre que celles de la liste ci-dessous change.
  - `status` : seulement `VALID` vers `CANCELLED` (avec `cancelReason`, `cancelledBy`, `cancelledAt` qui passent de vide à renseigné) ou `VALID` vers `BOUNCED` (avec `bounceReason`, `bouncedBy`, `bouncedAt` de vide à renseigné). Un versement annulé ou impayé ne change plus de statut. Les colonnes d'annulation et d'impayé ne changent pas sans le changement de statut correspondant.
  - `collectedBy` : changement d'encaisseur (donnée commerciale).
  - `cashAccountId`, `warehouseId` : seulement de vide à renseigné (reprises de données).
  - `fiscalHash` : seulement de vide à renseigné, une fois, comme pour `sales`.
  - `version`, `updatedAt` : compteurs techniques.
- Ne sont jamais modifiables : numéro, client, vente liée, montant, mode, référence, banque, échéance, date de réception.

### Écritures existantes qui restent permises

Les écritures de l'application suivantes ont été relevées une par une et respectent les listes ci-dessus : modification et validation d'un brouillon, vente rapide, bon de livraison issu d'une commande, facture issue de BL et son annulation (détachement des BL), annulation, avoir, changement de vendeur, changement d'encaisseur, annulation et impayé d'un versement, reprises de trésorerie et d'unités.

## Date des documents

La date d'un bon de livraison, d'une facture ou d'une vente comptoir est contrôlée par le serveur au moment de la validation, jamais par l'appareil de l'utilisateur. Le jour de référence est le jour calendaire d'Alger (fuseau `Africa/Algiers`, sans changement d'heure) de l'horloge du serveur.

- Un brouillon peut porter n'importe quelle date : il n'a pas de numéro et rien n'est encore comptabilisé.
- À la validation (validation d'un brouillon, vente rapide, bon de livraison issu d'une commande, facture issue de BL) :
  - date du jour : acceptée ;
  - date d'hier, dans la même année civile : acceptée seulement avec un motif de 3 à 255 caractères (erreur `BACKDATE_REASON_REQUIRED` sinon) ;
  - toute autre date (plus ancienne, future, ou hier d'une autre année, par exemple le 31 décembre le 1er janvier) : refusée (erreur `DOCUMENT_DATE_NOT_ALLOWED`, avec la date demandée et le jour du serveur). Le refus annule toute la validation : rien n'est enregistré.
- Une vente rapide envoyée sans date prend le jour du serveur. Un bon de livraison issu d'une commande prend toujours le jour de la livraison.
- Quand la date est celle d'hier, le motif est enregistré sur le document (`backdateReason`), avec l'auteur de la validation (`backdatedBy`), et une ligne `SALE_BACKDATED` est écrite dans le journal d'audit dans la même transaction (date du document, jour du serveur, motif). Quand la date est celle du jour, aucun motif n'est conservé.
- Le document imprimé affiche « Date du document : JJ/MM/AAAA (saisie le JJ/MM/AAAA, motif : ...) » : le jour de saisie est le jour d'Alger de la validation.
- Les colonnes `backdateReason`, `backdatedBy` et `softwareVersion` de `sales` sont écrites pendant que la vente est au statut `DRAFT` ou dans l'`UPDATE` qui la passe à `VALIDATED`. Elles ne figurent pas dans la liste des colonnes modifiables après validation : le verrouillage de la base les refuse ensuite, comme toute colonne ajoutée plus tard.

## Annulation et avoir

- **Annulation d'une vente validée** : possible uniquement le jour d'Alger de sa validation (comparaison du jour de `validatedAt` et du jour du serveur). Après ce jour, l'API répond `SALE_CANCEL_DAY_PASSED` avec l'indication `AVOIR` : la correction se fait par un avoir daté du jour. Cela vaut pour un bon de livraison, une facture, une vente comptoir et une facture qui regroupe des BL. L'abandon d'un brouillon reste possible à tout moment (il n'a pas de numéro).
- **Avoir** : un document numéroté `AV-AAAA-000001`, daté du jour, qui reprend les lignes, les prix et les taxes figés de la vente. Les chiffres des jours passés ne changent jamais.
  - Stock : les marchandises reviennent au coût de sortie (ou sont passées en casse).
  - Vente à un client : l'avoir est porté au crédit du compte du client (écriture `RETURN`). Un versement pris au moment de la vente reste sur le compte du client ; aucun remboursement en espèces n'est généré.
  - Vente comptoir (sans client) : l'argent ressort de la caisse ou du compte où le versement de la vente est entré. Le montant est le TTC de l'avoir, plafonné à ce que la vente détient encore (versements valides moins les remboursements des avoirs précédents, compte par compte). C'est un mouvement de caisse de type `REVERSAL` lié à l'avoir (référence `SaleReturn`), dans la même transaction. La ligne du versement n'est pas modifiée (elle est verrouillée). Un règlement par chèque ou virement ressort du compte bancaire où il est entré.
  - Emballages consignés (module Emballages, vente à un client) : chaque avoir rend une part des emballages, proportionnelle aux quantités rendues. Pour chaque type d'emballage, le solde laissé par la vente (livrés moins repris à la vente) est réparti entre les lignes selon leur quantité de base divisée par la contenance de l'emballage. Le total rendu après l'avoir est `arrondi(solde × part rendue)` (arrondi à l'entier le plus proche, moitié vers le haut), cumulé avec les avoirs précédents : l'avoir enregistre la différence. Le total ne dépasse donc jamais le solde, ne baisse jamais, et l'avoir qui complète toutes les lignes rend exactement le reste. Un avoir total équivaut à une annulation.
  - Le timbre fiscal d'une facture réglée en espèces n'est pas repris par un avoir (l'avoir porte sur le TTC).
  - Un avoir total, fait le lendemain, laisse le stock, le compte client et les emballages comme une annulation faite le jour même. Pour une vente à un client payée en partie à la vente, la différence est le versement, qui reste en crédit sur le compte au lieu d'être remboursé.
  - Une facture qui regroupe des BL ne se retourne pas : l'avoir se fait sur chaque BL.
- **Versements** : règle inchangée. Un versement saisi par erreur s'annule le jour même par son auteur ; au-delà, seule la permission `PAYMENT_CANCEL` permet l'annulation. Les versements pris avec une vente s'annulent avec la vente. Chaque annulation de versement produit un document `ANN-` (voir la section suivante).

## Documents d'annulation ANN

Chaque annulation d'une vente validée ou d'un versement produit un document numéroté `ANN-AAAA-000001` (séquence propre, par locataire et par année, sans trou : numéro attribué dans la transaction de l'annulation, rendu si elle échoue). Il est écrit dans la même transaction que l'annulation, son écriture au journal fiscal et le journal d'audit : tout ou rien.

- **Un seul ANN par document annulé** (index unique sur le locataire, le type de cible et l'identifiant de la cible). Une annulation de vente qui annule aussi ses versements produit un ANN pour la vente et un ANN pour chaque versement. L'annulation d'une facture issue de BL produit un seul ANN, pour la facture (les BL sont dégroupés, pas annulés).
- **Date** : le jour d'Alger de l'annulation, qui est toujours le jour de la validation (règle de la section « Annulation et avoir »).
- **Table `cancellations`**, en ajout seul (déclencheur `cancellations_no_update_delete`, SQLSTATE `FL001`, et interdiction dans la couche applicative) : `id`, `tenantId`, `number`, `targetType` (`SALE` ou `PAYMENT`), `targetId`, `targetNumber`, `targetDocType` (`BL`, `FAC` ou `VER`), `documentDate`, `totalHt`, `totalTva`, `totalTtc`, `timbre` (vente), `amount` (versement), `reason`, `createdBy`, `createdAt`, `softwareVersion`, `backfilled`, `fiscalHash`. Tous les montants sont **négatifs** (un zéro reste `0.00`, jamais `-0.00`). Pour une vente, `amount` est vide ; pour un versement, les totaux et le timbre sont vides.
- **Consultation** : `GET /cancellations/:id` (même droit que la lecture du document annulé : `SALES_VIEW` ou `PAYMENTS_VIEW`, avec le périmètre de l'utilisateur) et `GET /documents/ANN/:id/pdf`. La vente et le versement annulés exposent `cancellation: { id, number }`.
- **Impression** : modèle français « ANNULATION » : numéro, date, document annulé (type et numéro), montants en négatif, motif, auteur, `Debvora v<version>` et `Empreinte : <8 premiers caractères>`. Le tampon « ANNULÉ » du document d'origine reste.

## Journal fiscal chaîné

Chaque événement fiscal ajoute une ligne à la table `fiscal_journal`, en ajout seul (déclencheur `fiscal_journal_no_update_delete`, SQLSTATE `FL001`). Les lignes d'une même chaîne (un locataire, un type de document, une année) sont numérotées `seq` = 1, 2, 3, ... sans trou et chaînées : l'empreinte de chaque ligne dépend de celle de la ligne précédente. Modifier ou retirer une ligne passée casse toutes les empreintes suivantes.

### Chaînes et événements

| Chaîne (`docType`) | Événements (`kind`) |
|---|---|
| `BL`, `FAC` | `SALE_VALIDATED` : validation d'une vente, vente rapide, BL issu d'une commande, facture issue de BL |
| `AV` | `RETURN` : un avoir |
| `VER` | `PAYMENT` : un versement (direct ou pris avec une vente) ; `PAYMENT_BOUNCED` : un chèque impayé |
| `ANN` | `CANCELLATION` : un document d'annulation |

- L'année de la chaîne est l'année lue dans le numéro du document (jamais recalculée à partir d'une autre date), sauf pour `PAYMENT_BOUNCED` : un impayé ne prend pas de nouveau numéro, il est ajouté à la chaîne `VER` de l'année d'Alger du jour de l'impayé, avec le numéro du versement d'origine et un montant négatif.
- La ligne est écrite dans la transaction métier, juste après l'attribution du numéro, pendant que la ligne de la table `document_sequences` de cette chaîne est verrouillée (`SELECT ... FOR UPDATE`). Ce verrou sérialise les écrivains d'une chaîne : pas de bifurcation, pas de trou, même avec 20 ventes simultanées. Pour un impayé (pas de numéro), le même verrou est pris explicitement avant l'écriture.
- Une facture issue de BL a sa propre ligne `FAC`. Elle se reconnaît par la colonne `invoiceId` des BL qu'elle regroupe (chaque BL regroupé pointe vers la facture) ; la ligne elle-même ne porte pas cette information (la chaîne canonique ne change pas).
- Les clôtures (jour, mois, année) ont leur propre table `fiscal_closings` et leur propre chaîne : elles ne sont pas des lignes de ce journal.

### Champs d'une ligne

`id`, `tenantId`, `docType`, `year`, `seq`, `kind`, `refId` (identifiant du document : vente, avoir, versement ou annulation), `number`, `documentDate`, `businessDay` (jour d'Alger de `createdAt`), `clientId`, `totalHt`, `totalTva`, `totalTtc`, `timbre`, `amount`, `paymentMode`, `softwareVersion`, `createdAt`, `prevHash`, `hash`, `backfilled`.

Vente et avoir : totaux et timbre renseignés (un avoir n'a pas de timbre, un BL a un timbre à `0.00`), `amount` et `paymentMode` vides. Versement : `amount` et `paymentMode` renseignés, totaux vides. Impayé : `amount` négatif. Annulation de vente : totaux et timbre négatifs. Annulation de versement : `amount` négatif.

### Format canonique et empreinte

La chaîne canonique est la suite de ces 18 champs, séparés par le caractère `|`, dans cet ordre exact :

`tenantId|docType|year|seq|kind|refId|number|documentDate|businessDay|clientId|totalHt|totalTva|totalTtc|timbre|amount|paymentMode|softwareVersion|createdAt`

Formats :

- montants : deux décimales, point décimal, signe `-` conservé pour un montant négatif, aucun séparateur de milliers (`1190.00`, `-298.10`) ; un zéro s'écrit `0.00` (jamais `-0.00`) ;
- dates (`documentDate`, `businessDay`) : `AAAA-MM-JJ` ;
- `createdAt` : horodatage ISO 8601 en UTC avec les millisecondes et le `Z` final (`2026-12-20T09:15:30.123Z`) ;
- `year` et `seq` : entiers en écriture décimale ;
- champ vide, absent ou non applicable : chaîne vide (deux `|` côte à côte).

Empreinte : `hash = SHA-256 en hexadécimal minuscule de (prevHash + '|' + chaîne canonique)`, encodé en UTF-8. `prevHash` est l'empreinte de la ligne précédente de la même chaîne ; pour la première ligne d'une chaîne (`seq` = 1), `prevHash` vaut 64 zéros (`0000...0000`).

### Exemple calculé à la main

Première ligne de la chaîne `BL` 2026 d'un locataire (les valeurs sont celles du test automatique `fiscal-canonical.spec.ts`). Chaîne canonique :

```
3f2b8c1e-5a47-4d0e-9c1b-7a6e2d4f8b10|BL|2026|1|SALE_VALIDATED|9d1c6a52-0b3e-4f7a-8e21-5c4d7b9a1e33|BL-2026-000001|2026-12-20|2026-12-20|c0a8e7b4-2d65-4a19-b3f0-6e8d1a2c9f47|1000.00|190.00|1190.00|0.00|||1.4.0|2026-12-20T09:15:30.123Z
```

On la précède de 64 zéros et d'un `|`, puis on calcule SHA-256 :

```
printf '%s' '0000000000000000000000000000000000000000000000000000000000000000|3f2b8c1e-5a47-4d0e-9c1b-7a6e2d4f8b10|BL|2026|1|SALE_VALIDATED|9d1c6a52-0b3e-4f7a-8e21-5c4d7b9a1e33|BL-2026-000001|2026-12-20|2026-12-20|c0a8e7b4-2d65-4a19-b3f0-6e8d1a2c9f47|1000.00|190.00|1190.00|0.00|||1.4.0|2026-12-20T09:15:30.123Z' | shasum -a 256
ee0300e1a33057d08e1378b78623b64254d47ab5675b2b4c24e6dbdd2ea2d4a5
```

Deuxième ligne (un BL du 19 décembre saisi le 20, sans client ; `prevHash` = l'empreinte ci-dessus) :

```
printf '%s' 'ee0300e1a33057d08e1378b78623b64254d47ab5675b2b4c24e6dbdd2ea2d4a5|3f2b8c1e-5a47-4d0e-9c1b-7a6e2d4f8b10|BL|2026|2|SALE_VALIDATED|1e7f4b90-6c2d-4a85-9d03-8b5a3c6e2f71|BL-2026-000002|2026-12-19|2026-12-20||250.50|47.60|298.10|0.00|||1.4.0|2026-12-20T09:16:02.007Z' | shasum -a 256
77ab7af23cdf6adba2c5d063717222af2d344e1ddbf9f1104c4a94dc3985367d
```

### Empreinte sur les documents

- `sales.fiscalHash`, `payments.fiscalHash`, `sale_returns.fiscalHash` et `cancellations.fiscalHash` reçoivent l'empreinte de la ligne du journal du document. Elle est écrite avec le document : pour une vente, dans l'`UPDATE` qui la valide (ou à l'insertion du brouillon d'une facture issue de BL) ; pour un versement, un avoir et une annulation, dans l'`INSERT`.
- Sur `sales` et `payments`, la colonne est la seule colonne fiscale que le déclencheur laisse remplir après coup, **de vide à renseigné, une seule fois** (reprise des documents antérieurs à cette étape). Une valeur renseignée ne change plus et ne revient jamais à vide : le déclencheur refuse l'`UPDATE` avec `FL001`.
- Un avoir antérieur à F3 garde `fiscalHash` vide, car `sale_returns` est en ajout seul sans exception ; son empreinte se lit dans sa ligne du journal (`refId` = identifiant de l'avoir).
- Impression : le pied de page des BL, factures, avoirs, reçus de versement et annulations affiche `Debvora v<version> · Empreinte : <8 premiers caractères de l'empreinte>`. Un document sans empreinte n'affiche rien de plus.

## Version du logiciel

- **Format** : `AAAA.MM.JJ-xxxxxxx`, la date de construction (jour d'Alger) suivie des 7 premiers caractères du commit Git (par exemple `2026.12.20-0b1d183`). Elle est calculée par le workflow de déploiement et incorporée dans l'image du serveur (variable `APP_VERSION`). Hors production (développement, tests) : `dev-` suivi des 7 premiers caractères de `SENTRY_RELEASE`, ou `dev-unknown`.
- **Enregistrement** : colonne `softwareVersion` (40 caractères) sur chaque vente au moment de sa validation (validation, vente rapide, BL issu d'une commande, facture issue de BL), sur chaque avoir et chaque versement au moment de l'insertion. La version de l'enregistrement n'est jamais recalculée : une ligne ancienne garde la version qui l'a créée.
- **Impression** : le pied de page de chaque vente (BL, facture), avoir et reçu de versement affiche `Debvora v<version du document>`. Un document créé avant l'ajout de cette colonne n'a pas de version : le pied de page affiche `Debvora` seul (la version actuelle du logiciel n'est jamais imprimée sur un ancien document).
- **Consultation** : le point d'accès public `GET /health` renvoie la version en cours d'exécution dans le champ `version`.

### Ce qui n'est pas encore couvert

Livré par l'étape F3 en cours : les documents d'annulation `ANN-` et le journal fiscal chaîné (sections ci-dessus). Les étapes suivantes de la phase 45 ajoutent : les clôtures journalières, mensuelles et annuelles signées, la reprise des documents antérieurs au journal (les lignes `backfilled`), la vérification de la chaîne (`fiscal:verify`, page Intégrité des données) et la chaîne du journal d'audit (F3), puis l'export et l'archivage sur 10 ans (F4). Les sections correspondantes seront ajoutées ici. Tant que la reprise n'est pas faite, les documents créés avant le journal n'ont ni ligne de journal ni ANN (les ventes annulées avant F3 n'ont pas de document `ANN-`). Reste hors périmètre : les règles de date des achats, le certificat d'un organisme habilité, et le remboursement en espèces d'un avoir sur une vente à un client (aujourd'hui porté au crédit du compte).
