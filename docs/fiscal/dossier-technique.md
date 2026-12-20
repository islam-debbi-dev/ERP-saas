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
- Le même interdit existe aussi dans la couche applicative (liste des modèles en ajout seul).

### Table `payments` (versements)

Déclencheur `payments_fiscal_lock`, avant `UPDATE` ou `DELETE`, fonction `payments_fiscal_lock()`.

- `DELETE` : toujours refusé.
- `UPDATE` : refusé si une colonne autre que celles de la liste ci-dessous change.
  - `status` : seulement `VALID` vers `CANCELLED` (avec `cancelReason`, `cancelledBy`, `cancelledAt` qui passent de vide à renseigné) ou `VALID` vers `BOUNCED` (avec `bounceReason`, `bouncedBy`, `bouncedAt` de vide à renseigné). Un versement annulé ou impayé ne change plus de statut. Les colonnes d'annulation et d'impayé ne changent pas sans le changement de statut correspondant.
  - `collectedBy` : changement d'encaisseur (donnée commerciale).
  - `cashAccountId`, `warehouseId` : seulement de vide à renseigné (reprises de données).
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
- **Versements** : règle inchangée. Un versement saisi par erreur s'annule le jour même par son auteur ; au-delà, seule la permission `PAYMENT_CANCEL` permet l'annulation. Les versements pris avec une vente s'annulent avec la vente. Le document d'annulation numéroté `ANN-` viendra avec l'étape F3.

## Version du logiciel

- **Format** : `AAAA.MM.JJ-xxxxxxx`, la date de construction (jour d'Alger) suivie des 7 premiers caractères du commit Git (par exemple `2026.12.20-0b1d183`). Elle est calculée par le workflow de déploiement et incorporée dans l'image du serveur (variable `APP_VERSION`). Hors production (développement, tests) : `dev-` suivi des 7 premiers caractères de `SENTRY_RELEASE`, ou `dev-unknown`.
- **Enregistrement** : colonne `softwareVersion` (40 caractères) sur chaque vente au moment de sa validation (validation, vente rapide, BL issu d'une commande, facture issue de BL), sur chaque avoir et chaque versement au moment de l'insertion. La version de l'enregistrement n'est jamais recalculée : une ligne ancienne garde la version qui l'a créée.
- **Impression** : le pied de page de chaque vente (BL, facture), avoir et reçu de versement affiche `Debvora v<version du document>`. Un document créé avant l'ajout de cette colonne n'a pas de version : le pied de page affiche `Debvora` seul (la version actuelle du logiciel n'est jamais imprimée sur un ancien document).
- **Consultation** : le point d'accès public `GET /health` renvoie la version en cours d'exécution dans le champ `version`.

### Ce qui n'est pas encore couvert

Les étapes suivantes de la phase 45 ajoutent : les documents d'annulation numérotés `ANN-` et le journal fiscal chaîné par empreintes (F3), l'export et l'archivage sur 10 ans (F4). Les sections correspondantes seront ajoutées ici. Reste hors périmètre : les règles de date des achats, le certificat d'un organisme habilité, et le remboursement en espèces d'un avoir sur une vente à un client (aujourd'hui porté au crédit du compte).
