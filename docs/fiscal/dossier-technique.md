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

### Ce qui n'est pas encore couvert

Les étapes suivantes de la phase 45 ajoutent : la règle de date des documents (F2), les documents d'annulation numérotés `ANN-` et le journal fiscal chaîné par empreintes (F3), l'export et l'archivage sur 10 ans (F4). Les sections correspondantes seront ajoutées ici.
