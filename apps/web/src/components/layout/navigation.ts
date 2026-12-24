import {
  ArrowLeftRight,
  BadgePercent,
  Boxes,
  ChartLine,
  Coins,
  House,
  Route,
  ShoppingCart,
  UsersRound,
  Van,
  Banknote,
  ChartColumn,
  ChartPie,
  ClipboardList,
  Fingerprint,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  Map as MapIcon,
  MapPinCheck,
  MapPinHouse,
  MapPinned,
  Navigation,
  Package,
  PackageCheck,
  ReceiptText,
  Settings,
  Ship,
  Target,
  Trophy,
  Truck,
  type LucideIcon,
  Medal,
  UserCheck,
  Users,
  Wallet,
  Warehouse,
} from 'lucide-react';
import { Feature, PLANNER_ROLES, Permission, Role, ROLES } from '@erp/shared';

export type NavKey =
  | 'treasury'
  | 'overview'
  | 'dashboard'
  | 'sales'
  | 'versements'
  | 'clients'
  | 'clientsMap'
  | 'zones'
  | 'today'
  | 'tournees'
  | 'orders'
  | 'deliveries'
  | 'promotions'
  | 'objectives'
  | 'products'
  | 'purchases'
  | 'importFiles'
  | 'stock'
  | 'transfers'
  | 'vehicles'
  | 'flagged'
  | 'incentives'
  | 'expenses'
  | 'hr'
  | 'myAttendance'
  | 'myPayslips'
  | 'statistics'
  | 'rankings'
  | 'reports'
  | 'settings';

export interface NavItem {
  key: NavKey;
  url: string;
  icon: LucideIcon;
  /** A module outside the core (phase 13b): hidden when the company does not have it. */
  feature?: Feature;
  /** Only these roles see it (the API checks anyway); everyone when absent. */
  roles?: readonly Role[];
  /**
   * Who may open the page by URL, when that is wider than `roles`: the planners do not
   * work from a seller's or a livreur's screen, so their menu leaves it out, but the API
   * lets them in and they do open it (to deliver an order themselves, to see a round).
   */
  access?: readonly Role[];
  /** Only users with this permission see it (phase 25), whatever their role. */
  permission?: Permission;
}

/** Who plans the work: the office and the team leads (supervisor, chef de zone). */
const PLANNERS = PLANNER_ROLES;
/** A pré-vendeur takes commandes only: no sale, versement, truck or stock screen (40b). */
const NOT_PREVENDEUR = ROLES.filter((r) => r !== Role.PREVENDEUR);

export type NavGroupKey =
  | 'groupHome'
  | 'groupSales'
  | 'groupField'
  | 'groupStats'
  | 'groupStock'
  | 'groupFinance'
  | 'groupTeam';

export interface NavGroup {
  key: NavGroupKey;
  /** Drawn beside the section title. */
  icon: LucideIcon;
  items: NavItem[];
}

/** Icons live here; every label is resolved from `nav.<key>` at render time. */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    key: 'groupHome',
    icon: House,
    items: [
      // Phase 26: first for whoever sees more than one dépôt (the sidebar checks the count).
      {
        key: 'overview',
        url: '/vue-ensemble',
        icon: LayoutGrid,
        feature: Feature.MULTI_UNIT,
        permission: Permission.REPORTS_FINANCE,
      },
      { key: 'dashboard', url: '/tableau-de-bord', icon: LayoutDashboard },
    ],
  },
  {
    key: 'groupSales',
    icon: ShoppingCart,
    items: [
      { key: 'sales', url: '/ventes', icon: ReceiptText, roles: NOT_PREVENDEUR },
      { key: 'versements', url: '/versements', icon: Banknote, roles: NOT_PREVENDEUR },
      { key: 'clients', url: '/clients', icon: Users },
      // Phase 35: clients only get a point through phase 17 (GEO_CHECK).
      {
        key: 'clientsMap',
        url: '/clients/carte',
        icon: MapIcon,
        feature: Feature.GEO_CHECK,
        permission: Permission.CLIENTS_VIEW,
      },
      {
        key: 'promotions',
        url: '/promotions',
        icon: BadgePercent,
        feature: Feature.PROMOTIONS,
        roles: [...PLANNERS, Role.SELLER, Role.PREVENDEUR],
      },
    ],
  },
  {
    key: 'groupField',
    icon: Route,
    items: [
      // Phase 16: before 'tournees' so /tournees/aujourdhui is "today" for a seller.
      {
        key: 'today',
        url: '/tournees/aujourdhui',
        icon: Navigation,
        feature: Feature.TOURNEES,
        roles: [Role.SELLER, Role.PREVENDEUR],
        access: [...PLANNERS, Role.SELLER, Role.PREVENDEUR],
      },
      {
        key: 'tournees',
        url: '/tournees',
        icon: MapPinned,
        feature: Feature.TOURNEES,
        roles: PLANNERS,
      },
      {
        key: 'orders',
        url: '/commandes',
        icon: ClipboardList,
        feature: Feature.TOURNEES,
        roles: [...PLANNERS, Role.SELLER, Role.PREVENDEUR, Role.STOREKEEPER],
      },
      {
        key: 'deliveries',
        url: '/livraisons',
        icon: PackageCheck,
        feature: Feature.TOURNEES,
        roles: [Role.LIVREUR, Role.SELLER],
        access: [...PLANNERS, Role.LIVREUR, Role.SELLER],
      },
      // Phase 40b: the office writes the zones; a team lead reads his and moves his people.
      {
        key: 'zones',
        url: '/zones',
        icon: MapPinHouse,
        feature: Feature.SALES_FORCE,
        roles: PLANNERS,
      },
      {
        key: 'flagged',
        url: '/operations-signalees',
        icon: MapPinCheck,
        feature: Feature.GEO_CHECK,
        roles: PLANNERS,
      },
    ],
  },
  {
    key: 'groupStats',
    icon: ChartLine,
    items: [
      // Phase 37: sellers and livreurs only get the "Mon véhicule" card on the dashboard.
      {
        key: 'statistics',
        url: '/statistiques',
        icon: ChartPie,
        feature: Feature.DISTRIBUTION_STATS,
        roles: [...PLANNERS, Role.STOREKEEPER],
        permission: Permission.REPORTS_VIEW,
      },
      // Phase 42b: the tops, same rule as the statistics.
      {
        key: 'rankings',
        url: '/statistiques/classements',
        icon: Medal,
        feature: Feature.DISTRIBUTION_STATS,
        roles: [...PLANNERS, Role.STOREKEEPER],
        permission: Permission.REPORTS_VIEW,
      },
      // Phase 40e: the SVP targets. A team lead types them, a seller reads his own. The
      // menu follows the permission, not the role (TARGETS_EDIT brings TARGETS_VIEW).
      {
        key: 'objectives',
        url: '/objectifs',
        icon: Target,
        feature: Feature.INCENTIVES,
        permission: Permission.TARGETS_VIEW,
      },
      { key: 'reports', url: '/rapports', icon: ChartColumn },
    ],
  },
  {
    key: 'groupStock',
    icon: Boxes,
    items: [
      { key: 'products', url: '/produits', icon: Package },
      { key: 'purchases', url: '/achats', icon: Truck, roles: NOT_PREVENDEUR },
      {
        key: 'importFiles',
        url: '/achats/dossiers',
        icon: Ship,
        feature: Feature.IMPORT_COSTS,
        roles: [Role.OWNER, Role.MANAGER],
      },
      { key: 'stock', url: '/stock', icon: Warehouse, roles: NOT_PREVENDEUR },
      // Phase 48: the chargements and the requests waiting for the magasinier.
      {
        key: 'transfers',
        url: '/stock/transferts',
        icon: ArrowLeftRight,
        feature: Feature.WAREHOUSES,
        permission: Permission.STOCK_TRANSFER,
        roles: NOT_PREVENDEUR,
      },
      // Phase 36: trucks, their identity and their driver of the day.
      {
        key: 'vehicles',
        url: '/stock/vehicules',
        icon: Van,
        feature: Feature.WAREHOUSES,
        roles: PLANNERS,
      },
    ],
  },
  {
    key: 'groupFinance',
    icon: Coins,
    items: [
      // Phase 34, in every edition: who may see the balances.
      {
        key: 'treasury',
        url: '/tresorerie',
        icon: Landmark,
        feature: Feature.TREASURY,
        permission: Permission.TREASURY_VIEW,
      },
      // Phase 25, in every edition: anyone who may see the dépenses.
      {
        key: 'expenses',
        url: '/depenses',
        icon: Wallet,
        feature: Feature.EXPENSES,
        permission: Permission.EXPENSES_VIEW,
      },
      {
        key: 'incentives',
        url: '/primes',
        icon: Trophy,
        feature: Feature.INCENTIVES,
        roles: [Role.OWNER, Role.MANAGER],
      },
    ],
  },
  {
    key: 'groupTeam',
    icon: UsersRound,
    items: [
      // Phase 31: managers of the DRH; "Mon pointage" only for a user with an employee file.
      {
        key: 'hr',
        url: '/rh',
        icon: UserCheck,
        feature: Feature.HR,
        permission: Permission.HR_VIEW,
      },
      { key: 'myAttendance', url: '/mon-pointage', icon: Fingerprint, feature: Feature.HR },
      { key: 'myPayslips', url: '/mes-bulletins', icon: ReceiptText, feature: Feature.PAYROLL },
    ],
  },
];

/** Kept apart from the groups: it sits at the bottom of the sidebar, next to the user menu. */
export const NAV_FOOTER_ITEM: NavItem = { key: 'settings', url: '/parametres', icon: Settings };

/** Flat list in menu order, the footer item last. */
export const NAV_ITEMS: readonly NavItem[] = [
  ...NAV_GROUPS.flatMap((g) => g.items),
  NAV_FOOTER_ITEM,
];

/**
 * Whether the menu shows an item: its module, the role (when known) and the permission
 * (when the permissions are known).
 */
export function isNavItemVisible(
  item: NavItem,
  features: readonly Feature[],
  role?: Role,
  permissions?: readonly Permission[],
): boolean {
  return (
    (!item.feature || features.includes(item.feature)) &&
    (!item.roles || !role || item.roles.includes(role)) &&
    (!item.permission || !permissions || permissions.includes(item.permission))
  );
}

/**
 * The menu of a company: items of modules it does not have are left out, then items of
 * other roles (when the role is known), then items needing a permission the user lacks
 * (when his permissions are known), then empty groups.
 */
export function visibleNavGroups(
  features: readonly Feature[],
  groups: readonly NavGroup[] = NAV_GROUPS,
  role?: Role,
  permissions?: readonly Permission[],
): NavGroup[] {
  return groups
    .map((g) => ({
      ...g,
      items: g.items.filter((item) => isNavItemVisible(item, features, role, permissions)),
    }))
    .filter((g) => g.items.length > 0);
}

const matches = (pathname: string, url: string) =>
  pathname === url || pathname.startsWith(`${url}/`);

/** The most specific item wins: /achats/dossiers is not also /achats. */
export function isActive(pathname: string, url: string): boolean {
  if (!matches(pathname, url)) return false;
  return !NAV_ITEMS.some(
    (i) => i.url.length > url.length && i.url.startsWith(`${url}/`) && matches(pathname, i.url),
  );
}

export function currentNavItem(pathname: string): NavItem | undefined {
  return NAV_ITEMS.find((item) => isActive(pathname, item.url));
}

/** The group of the page being shown; none for the footer item or a path outside the menu. */
export function groupOfPath(pathname: string): NavGroupKey | undefined {
  const key = currentNavItem(pathname)?.key;
  return NAV_GROUPS.find((g) => g.items.some((i) => i.key === key))?.key;
}

/** A section with one visible item shows the item alone, without a title. */
export function showGroupTitle(group: NavGroup): boolean {
  return group.items.length > 1;
}

/**
 * Which sections are unfolded: the user's last choice, else all of them on a desktop and
 * none on a phone. The section of the current page is always open.
 */
export function initialOpenGroups(
  stored: Partial<Record<NavGroupKey, boolean>>,
  currentGroup: NavGroupKey | undefined,
  isMobile: boolean,
): Record<NavGroupKey, boolean> {
  return Object.fromEntries(
    NAV_GROUPS.map(({ key }) => [key, key === currentGroup || (stored[key] ?? !isMobile)]),
  ) as Record<NavGroupKey, boolean>;
}

/**
 * Pages under a menu item that keep their own rule instead of the item's. The follow-up of
 * the targets has its own module and scope (phase 40e): the six roles that had it, whatever
 * TARGETS_VIEW says.
 */
const OWN_RULE_PAGES: readonly NavItem[] = [
  {
    key: 'objectives',
    url: '/objectifs/suivi',
    icon: Target,
    feature: Feature.DISTRIBUTION_STATS,
    roles: [
      Role.OWNER,
      Role.MANAGER,
      Role.AREA_MANAGER,
      Role.SUPERVISOR,
      Role.SELLER,
      Role.PREVENDEUR,
    ],
  },
];

/** The item whose rule a path follows: an own-rule page first, else its menu item. */
function ruleOf(pathname: string): NavItem | undefined {
  return OWN_RULE_PAGES.find((p) => matches(pathname, p.url)) ?? currentNavItem(pathname);
}

/**
 * Whether a page is closed to this user: the menu item that owns the path is reserved to
 * other roles (`access` when the item has one, its `roles` otherwise), or needs a
 * permission he lacks. This is the menu's rule for a URL typed or kept from another
 * session, so that a livreur does not get the planners' screens with buttons the API
 * will refuse.
 *
 * A module the company does not have is not "forbidden": its page says which edition has
 * it (FeatureGate). A path no menu item owns is open (the API still checks).
 */
export function routeForbidden(
  pathname: string,
  features: readonly Feature[],
  role: Role,
  permissions: readonly Permission[],
): boolean {
  const item = ruleOf(pathname);
  if (!item) return false;
  if (item.feature && !features.includes(item.feature)) return false;
  const allowed = item.access ?? item.roles;
  if (allowed && !allowed.includes(role)) return true;
  return item.permission !== undefined && !permissions.includes(item.permission);
}
