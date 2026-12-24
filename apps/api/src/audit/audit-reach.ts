import { Permission } from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { can } from '../auth/permissions';
import { Prisma } from '../generated/prisma/client';
import type { ScopeService, WarehouseScope } from '../sales-force/scope.service';

/**
 * Which journal lines of `audit_logs a` a user who does not see every dépôt may read
 * (audit 02, B-5). A line about a row of a dépôt follows that row's reach (the same rule as
 * the screen of that row); a line about anything company-wide stays. `entityId` is the id of
 * the row named in each branch. A branch that finds no row hides the line.
 *
 * A new audit `entity` that belongs to a dépôt needs its branch here.
 */
export function auditReachSql(
  scope: ScopeService,
  units: WarehouseScope & { warehouseIds: string[] },
  user: CurrentUserInfo,
): Prisma.Sql {
  const ids = units.warehouseIds;
  const at = { userId: user.id, defaultWarehouseId: units.defaultWarehouseId };
  const ref = Prisma.sql`a."entityId"::uuid`;
  /** A row of `table x` with its own `warehouseId`; without one, the dépôt principal's. */
  const own = (table: string, creator: string, id: Prisma.Sql = ref) =>
    Prisma.sql`EXISTS (SELECT 1 FROM ${Prisma.raw(table)} x
      WHERE x.id = ${id} AND x."tenantId" = a."tenantId"
        AND ${scope.warehouseSql(at, ids, 'x', creator)})`;
  /** The line is about a dépôt or a truck itself. */
  const depot = Prisma.sql`${ref} = ANY(${ids}::uuid[])`;
  const employeeReach = scope.warehouseSql(at, ids, 'x', 'createdBy');
  /** A row of `table c` that belongs to an employee. */
  const ofEmployee = (table: string) =>
    Prisma.sql`EXISTS (SELECT 1 FROM ${Prisma.raw(table)} c
      JOIN employees x ON x.id = c."employeeId"
      WHERE c.id = ${ref} AND c."tenantId" = a."tenantId" AND ${employeeReach})`;
  // As `CashLedgerService.inReach`: an account without a dépôt is for TREASURY_VIEW.
  const account = Prisma.sql`(x."warehouseId" = ANY(${ids}::uuid[])
    OR (x."warehouseId" IS NULL AND ${can(user, Permission.TREASURY_VIEW)}::boolean))`;
  const truckVisible = (table: string) =>
    Prisma.sql`NOT EXISTS (SELECT 1 FROM ${Prisma.raw(table)} x
      WHERE x.id = ${ref} AND x."tenantId" = a."tenantId"
        AND x."vehicleId" IS NOT NULL AND x."vehicleId" <> ALL(${ids}::uuid[]))`;

  const sale = own('sales', 'createdBy');
  const purchase = own('purchases', 'createdBy');
  const payment = own('payments', 'receivedBy');
  const order = own('orders', 'createdBy');
  const expense = own('expenses', 'createdBy');
  const transfer = Prisma.sql`EXISTS (SELECT 1 FROM stock_transfers x
    WHERE x.id = ${ref} AND x."tenantId" = a."tenantId"
      AND (x."fromWarehouseId" = ANY(${ids}::uuid[]) OR x."toWarehouseId" = ANY(${ids}::uuid[])))`;
  const loadRequest = Prisma.sql`EXISTS (SELECT 1 FROM load_requests x
    WHERE x.id = ${ref} AND x."tenantId" = a."tenantId"
      AND x."fromWarehouseId" = ANY(${ids}::uuid[]))`;
  const saleReturn = own('sale_returns', 'createdBy');

  return Prisma.sql`CASE a.entity
    WHEN 'Sale' THEN ${sale}
    WHEN 'BL' THEN ${sale}
    WHEN 'FAC' THEN ${sale}
    WHEN 'AV' THEN ${saleReturn}
    WHEN 'Payment' THEN ${payment}
    WHEN 'VER' THEN ${payment}
    WHEN 'Purchase' THEN ${purchase}
    WHEN 'BR' THEN ${purchase}
    WHEN 'SupplierPayment' THEN ${own('supplier_payments', 'paidBy')}
    WHEN 'Order' THEN ${order}
    WHEN 'BC' THEN ${order}
    WHEN 'StockTransfer' THEN ${transfer}
    WHEN 'TR' THEN ${transfer}
    WHEN 'LoadRequest' THEN ${loadRequest}
    WHEN 'Inventory' THEN ${own('inventories', 'createdBy')}
    WHEN 'SellerSession' THEN ${own('seller_sessions', 'createdBy')}
    -- Stock openings and adjustments have no row: the dépôt is in the line itself.
    WHEN 'Stock' THEN COALESCE(a.after->>'warehouseId' = ANY(${ids}::text[]), FALSE)
    WHEN 'Warehouse' THEN ${depot}
    WHEN 'VehicleTarget' THEN ${depot}
    WHEN 'Route' THEN ${truckVisible('routes')}
    WHEN 'Visit' THEN ${truckVisible('visits')}
    WHEN 'Expense' THEN ${expense}
    WHEN 'EmployeeAdvance' THEN ${expense}
    WHEN 'SalaryPayment' THEN ${expense}
    WHEN 'RentContract' THEN EXISTS (SELECT 1 FROM rent_contracts x
      WHERE x.id = ${ref} AND x."tenantId" = a."tenantId"
        AND x."warehouseId" = ANY(${ids}::uuid[]))
    WHEN 'PayrollRun' THEN EXISTS (SELECT 1 FROM payroll_runs x
      WHERE x.id = ${ref} AND x."tenantId" = a."tenantId"
        AND x."warehouseId" = ANY(${ids}::uuid[]))
    WHEN 'Employee' THEN ${own('employees', 'createdBy')}
    WHEN 'EmployeeSalary' THEN ${ofEmployee('employee_salaries')}
    WHEN 'EmployeePayItem' THEN ${ofEmployee('employee_pay_items')}
    WHEN 'EmployeeLedgerEntry' THEN ${ofEmployee('employee_ledger_entries')}
    WHEN 'LeaveRequest' THEN ${ofEmployee('leave_requests')}
    -- A day marked for someone names the employee; a correction or a check-in the event.
    WHEN 'AttendanceEvent' THEN
      (${own('employees', 'createdBy')} OR ${ofEmployee('attendance_events')})
    WHEN 'CashAccount' THEN EXISTS (SELECT 1 FROM cash_accounts x
      WHERE x.id = ${ref} AND x."tenantId" = a."tenantId" AND ${account})
    WHEN 'CashTransfer' THEN EXISTS (SELECT 1 FROM cash_transfers c
      JOIN cash_accounts x ON x.id IN (c."fromAccountId", c."toAccountId")
      WHERE c.id = ${ref} AND c."tenantId" = a."tenantId" AND ${account})
    -- A link to a facture follows the sale; a link to a relevé is about the client.
    WHEN 'ShareLink' THEN NOT EXISTS (SELECT 1 FROM share_links l
      WHERE l.id = ${ref} AND l."tenantId" = a."tenantId" AND l."docType" = 'FACTURE'
        AND NOT ${own('sales', 'createdBy', Prisma.sql`l."docId"`)})
    WHEN 'GeoCheck' THEN EXISTS (SELECT 1 FROM geo_checks g
      WHERE g.id = ${ref} AND g."tenantId" = a."tenantId" AND CASE g."refType"
        WHEN 'SALE' THEN ${own('sales', 'createdBy', Prisma.sql`g."refId"`)}
        WHEN 'PAYMENT' THEN ${own('payments', 'receivedBy', Prisma.sql`g."refId"`)}
        WHEN 'VISIT' THEN NOT EXISTS (SELECT 1 FROM visits x
          WHERE x.id = g."refId" AND x."vehicleId" IS NOT NULL
            AND x."vehicleId" <> ALL(${ids}::uuid[]))
        ELSE EXISTS (SELECT 1 FROM attendance_events c
          JOIN employees x ON x.id = c."employeeId"
          WHERE c.id = g."refId" AND ${employeeReach})
      END)
    ELSE TRUE
  END`;
}
