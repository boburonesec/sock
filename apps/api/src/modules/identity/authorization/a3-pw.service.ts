import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../../prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestContext } from '../request-context/request-context.types';
import type { A2Binding } from './a2-scoped-policy';
import { compilePwScope, pwObjectAllowed, pwWhere, type PwResource, type PwScope } from './a3-pw-policy';

export type PwSession = { context: RequestContext; bindings: A2Binding[]; loadedAt: Date };
export type PwPage<T> = { data: T[]; total: number; nextOffset: number | null };

/** Target-only read model. No LEGACY/SHADOW controller calls this for responses. */
@Injectable()
export class A3PwService {
  constructor(private readonly prisma: PrismaService) {}

  private async page<T>(rows: Prisma.PrismaPromise<T[]>, count: Prisma.PrismaPromise<number>, offset: number): Promise<PwPage<T>> {
    const [data, total] = await this.prisma.$transaction([rows, count],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { data, total, nextOffset: offset + data.length < total ? offset + data.length : null };
  }

  async load(context: RequestContext, client: PrismaService | Prisma.TransactionClient = this.prisma): Promise<PwSession> {
    const rows = await client.userRole.findMany({
      where: { tenantId: context.tenantId, userId: context.userId },
      select: {
        scopeKind: true, factoryId: true,
        role: { select: { deletedAt: true, permissions: { select: {
          scopeMode: true, permission: { select: { key: true } },
        } } } },
        stageScopes: { select: { stageId: true } },
        warehouseScopes: { select: { warehouseId: true } },
      },
    });
    return { context, loadedAt: new Date(), bindings: rows.map((row) => ({
      scopeKind: row.scopeKind, factoryId: row.factoryId,
      roleArchived: !!row.role.deletedAt,
      grants: row.role.permissions.map((grant) => ({ key: grant.permission.key, scopeMode: grant.scopeMode })),
      stageIds: row.stageScopes.map((scope) => scope.stageId),
      warehouseIds: row.warehouseScopes.map((scope) => scope.warehouseId),
    })) };
  }

  /** A4 mutation callers must acquire this tenant fence before object locks or writes. */
  async authorizedTransaction<T>(context: RequestContext,
    execute: (tx: Prisma.TransactionClient, session: PwSession) => Promise<T>): Promise<T> {
    if (!context.authorizationRevision) throw new ForbiddenException('Authorization context is incomplete.');
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ authorizationRevision: bigint }>>`
        SELECT "authorizationRevision" FROM "Tenant"
        WHERE "id" = ${context.tenantId} FOR SHARE`;
      if (rows.length !== 1 || rows[0].authorizationRevision.toString() !== context.authorizationRevision)
        throw new ConflictException('Authorization changed; refresh session.');
      const session = await this.load(context, tx);
      return execute(tx, session);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  scope(session: PwSession, action: string, resource: PwResource): PwScope {
    const c = session.context;
    const result = compilePwScope({ action, resource, tenantId: c.tenantId,
      factoryId: c.activeFactoryId ?? '', userId: c.userId,
      membershipFactoryIds: c.accessibleFactoryIds, bindings: session.bindings,
      at: session.loadedAt });
    if (result.status !== 'ALLOW') throw new ForbiddenException('Bu amal uchun ruxsatingiz yo‘q.');
    return result.scope;
  }

  /** Detail and mutation callers pass their object id to the same predicate. */
  async assertStageInventory(session: PwSession, id: string, action = 'production.view',
    client: PrismaService | Prisma.TransactionClient = this.prisma) {
    const scope = this.scope(session, action, 'STAGE');
    const row = await client.stageInventory.findFirst({ where: { ...pwWhere.stageInventory(scope), id }, select: { id: true } });
    if (!row) throw new NotFoundException('Ma’lumot topilmadi.');
  }

  async assertWarehouse(session: PwSession, id: string, action: string,
    client: PrismaService | Prisma.TransactionClient = this.prisma) {
    const scope = this.scope(session, action, 'WAREHOUSE');
    const row = await client.warehouse.findFirst({ where: { ...pwWhere.warehouse(scope), AND: { id } }, select: { id: true } });
    if (!row) throw new NotFoundException('Ma’lumot topilmadi.');
  }

  async assertMachine(session: PwSession, id: string, action = 'machines.write',
    client: PrismaService | Prisma.TransactionClient = this.prisma) {
    const scope = this.scope(session, action, 'MACHINE');
    const row = await client.machine.findFirst({ where: { ...pwWhere.machine(scope), id }, select: { id: true } });
    if (!row) throw new NotFoundException('Ma’lumot topilmadi.');
  }

  async assertSourceStage(session: PwSession, id: string, action = 'production.movement.create',
    client: PrismaService | Prisma.TransactionClient = this.prisma) {
    const scope = this.scope(session, action, 'STAGE');
    if (!pwObjectAllowed(scope, id)) throw new NotFoundException('Ma’lumot topilmadi.');
    const row = await client.productionStage.findFirst({ where: { id,
      tenantId: scope.tenantId, factoryId: scope.factoryId, deletedAt: null }, select: { id: true } });
    if (!row) throw new NotFoundException('Ma’lumot topilmadi.');
  }

  async assertReceiptTarget(session: PwSession, zoneId: string,
    client: PrismaService | Prisma.TransactionClient = this.prisma) {
    const scope = this.scope(session, 'warehouse.receipt.create', 'WAREHOUSE');
    const zone = await client.warehouseZone.findFirst({ where: { ...pwWhere.zone(scope),
      AND: { id: zoneId } }, select: { id: true, warehouseId: true } });
    if (!zone) throw new NotFoundException('Ma’lumot topilmadi.');
    // This is a minimal handoff eligibility check, not permission to read the
    // production source inventory. The stock decrement stays in WarehouseService.
    const factory = await client.factory.findFirst({ where: { id: scope.factoryId,
      tenantId: scope.tenantId, deletedAt: null,
      warehouseHandoffStage: { deletedAt: null } }, select: { id: true } });
    if (!factory) throw new NotFoundException('Ma’lumot topilmadi.');
    return zone;
  }

  async assertRun(session: PwSession, id: string, action = 'production.runs.manage',
    client: PrismaService | Prisma.TransactionClient = this.prisma) {
    const scope = this.scope(session, action, 'MACHINE');
    const row = await client.productionRun.findFirst({ where: { ...pwWhere.run(scope), id }, select: { id: true } });
    if (!row) throw new NotFoundException('Ma’lumot topilmadi.');
  }

  /** C3b mutation fence: tenant lock is already held by authorizedTransaction. */
  async assertMachineForMutation(session: PwSession, machineId: string, action: string,
    tx: Prisma.TransactionClient, workShiftId?: string, mechanicId?: string,
    exclusive = false): Promise<void> {
    const scope = this.scope(session, action, 'MACHINE');
    const machines = exclusive
      ? await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Machine"
          WHERE "id" = ${machineId} AND "tenantId" = ${scope.tenantId}
            AND "factoryId" = ${scope.factoryId} AND "status" = 'ACTIVE'
            AND "deletedAt" IS NULL FOR UPDATE`
      : await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Machine"
          WHERE "id" = ${machineId} AND "tenantId" = ${scope.tenantId}
            AND "factoryId" = ${scope.factoryId} AND "status" = 'ACTIVE'
            AND "deletedAt" IS NULL FOR SHARE`;
    if (machines.length !== 1) throw new NotFoundException('Ma’lumot topilmadi.');
    if (scope.kind !== 'ASSIGNED') return;
    const assignments = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT a."id" FROM "MachineMechanicAssignment" a
      JOIN "Employee" e ON e."id" = a."mechanicId"
        AND e."tenantId" = a."tenantId" AND e."factoryId" = a."factoryId"
      JOIN "User" u ON u."employeeId" = e."id" AND u."tenantId" = e."tenantId"
      WHERE a."tenantId" = ${scope.tenantId} AND a."factoryId" = ${scope.factoryId}
        AND a."machineId" = ${machineId}
        AND (${workShiftId ?? null}::text IS NULL OR a."workShiftId" = ${workShiftId ?? null})
        AND (${mechanicId ?? null}::text IS NULL OR a."mechanicId" = ${mechanicId ?? null})
        AND a."validFrom" <= ${scope.at}
        AND (a."validTo" IS NULL OR a."validTo" > ${scope.at})
        AND e."status" = 'ACTIVE' AND e."deletedAt" IS NULL
        AND u."id" = ${scope.userId} AND u."status" = 'ACTIVE' AND u."deletedAt" IS NULL
      FOR SHARE OF a, e, u`;
    if (assignments.length === 0) throw new NotFoundException('Ma’lumot topilmadi.');
  }

  /** A run row lock serializes status transitions and intake on one run. */
  async assertRunForMutation(session: PwSession, id: string, action: string,
    tx: Prisma.TransactionClient, requireWorkers = false): Promise<void> {
    const scope = this.scope(session, action, 'MACHINE');
    const runs = await tx.$queryRaw<Array<{ machineId: string; workShiftId: string;
      mechanicEmployeeId: string; operatorEmployeeId: string }>>`
      SELECT "machineId", "workShiftId", "mechanicEmployeeId", "operatorEmployeeId" FROM "ProductionRun"
      WHERE "id" = ${id} AND "tenantId" = ${scope.tenantId}
        AND "factoryId" = ${scope.factoryId} FOR UPDATE`;
    if (runs.length !== 1) throw new NotFoundException('Ma’lumot topilmadi.');
    await this.assertMachineForMutation(session, runs[0].machineId, action, tx,
      runs[0].workShiftId, runs[0].mechanicEmployeeId);
    if (requireWorkers) {
      const employees = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Employee" WHERE "tenantId" = ${scope.tenantId}
        AND "factoryId" = ${scope.factoryId} AND "id" IN
          (${runs[0].mechanicEmployeeId}, ${runs[0].operatorEmployeeId})
        AND "status" = 'ACTIVE' AND "deletedAt" IS NULL ORDER BY "id" FOR SHARE`;
      if (employees.length !== 2) throw new NotFoundException('Ma’lumot topilmadi.');
    }
  }

  async assertWorkerActivitySource(session: PwSession, stageId: string, employeeId: string,
    tx: Prisma.TransactionClient): Promise<void> {
    const scope = this.scope(session, 'production.activity.create', 'STAGE');
    if (!pwObjectAllowed(scope, stageId)) throw new NotFoundException('Ma’lumot topilmadi.');
    const stages = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "ProductionStage" WHERE "id" = ${stageId}
      AND "tenantId" = ${scope.tenantId} AND "factoryId" = ${scope.factoryId}
      AND "deletedAt" IS NULL FOR SHARE`;
    if (stages.length !== 1) throw new NotFoundException('Ma’lumot topilmadi.');
    const employees = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Employee" WHERE "id" = ${employeeId}
      AND "tenantId" = ${scope.tenantId} AND "factoryId" = ${scope.factoryId}
      AND "status" = 'ACTIVE' AND "deletedAt" IS NULL FOR SHARE`;
    if (employees.length !== 1) throw new NotFoundException('Ma’lumot topilmadi.');
    const assignments = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "EmployeeStageAssignment"
      WHERE "tenantId" = ${scope.tenantId} AND "factoryId" = ${scope.factoryId}
      AND "employeeId" = ${employeeId} AND "productionStageId" = ${stageId} FOR SHARE`;
    if (assignments.length !== 1) throw new NotFoundException('Ma’lumot topilmadi.');
  }

  /** Object lock precedes machine/assignment validation; task assignee cannot widen machine scope. */
  async assertTaskForMutation(session: PwSession, id: string, tx: Prisma.TransactionClient) {
    const scope = this.scope(session, 'maintenance.task.update', 'MACHINE');
    const rows = await tx.$queryRaw<Array<{ machineId: string; assigneeMechanicId: string }>>`
      SELECT "machineId", "assigneeMechanicId" FROM "MaintenanceTask"
      WHERE "id" = ${id} AND "tenantId" = ${scope.tenantId}
        AND "factoryId" = ${scope.factoryId} FOR UPDATE`;
    if (rows.length !== 1) throw new NotFoundException('Ma’lumot topilmadi.');
    await this.assertMachineForMutation(session, rows[0].machineId,
      'maintenance.task.update', tx, undefined, rows[0].assigneeMechanicId);
  }

  async assertRoundForMutation(session: PwSession, id: string, tx: Prisma.TransactionClient) {
    const scope = this.scope(session, 'quality.measurements.write', 'MACHINE');
    const rows = await tx.$queryRaw<Array<{ machineId: string; mechanicEmployeeId: string }>>`
      SELECT "machineId", "mechanicEmployeeId" FROM "InspectionRound"
      WHERE "id" = ${id} AND "tenantId" = ${scope.tenantId}
        AND "factoryId" = ${scope.factoryId} FOR UPDATE`;
    if (rows.length !== 1) throw new NotFoundException('Ma’lumot topilmadi.');
    await this.assertMachineForMutation(session, rows[0].machineId,
      'quality.measurements.write', tx, undefined, rows[0].mechanicEmployeeId);
  }

  async assertIssueForMutation(session: PwSession, id: string, action: string,
    tx: Prisma.TransactionClient, lockRun = false) {
    const scope = this.scope(session, action, 'MACHINE');
    const rows = await tx.$queryRaw<Array<{ machineId: string; mechanicEmployeeId: string;
      productionRunId: string }>>`
      SELECT "machineId", "mechanicEmployeeId", "productionRunId" FROM "QualityIssue"
      WHERE "id" = ${id} AND "tenantId" = ${scope.tenantId}
        AND "factoryId" = ${scope.factoryId} FOR UPDATE`;
    if (rows.length !== 1) throw new NotFoundException('Ma’lumot topilmadi.');
    if (lockRun) {
      const run = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "ProductionRun" WHERE "id" = ${rows[0].productionRunId}
          AND "tenantId" = ${scope.tenantId} AND "factoryId" = ${scope.factoryId} FOR UPDATE`;
      if (run.length !== 1) throw new NotFoundException('Ma’lumot topilmadi.');
    }
    await this.assertMachineForMutation(session, rows[0].machineId,
      action, tx, undefined, rows[0].mechanicEmployeeId);
    return rows[0];
  }

  async assertTask(session: PwSession, id: string, action = 'maintenance.write',
    client: PrismaService | Prisma.TransactionClient = this.prisma) {
    const scope = this.scope(session, action, 'MACHINE');
    const row = await client.maintenanceTask.findFirst({ where: { ...pwWhere.maintenanceTask(scope), id }, select: { id: true } });
    if (!row) throw new NotFoundException('Ma’lumot topilmadi.');
  }

  async stageInventoryPage(session: PwSession, offset = 0, limit = 50): Promise<PwPage<{
    id: string; productionStageId: string; productVariantId: string; quantity: number;
  }>> {
    const scope = this.scope(session, 'production.view', 'STAGE');
    const where = pwWhere.stageInventory(scope);
    const [data, total] = await this.prisma.$transaction([
      this.prisma.stageInventory.findMany({ where, select: {
        id: true, productionStageId: true, productVariantId: true, quantity: true,
      }, orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
      this.prisma.stageInventory.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { data, total, nextOffset: offset + data.length < total ? offset + data.length : null };
  }

  async stockPage(session: PwSession, offset = 0, limit = 50) {
    const scope = this.scope(session, 'warehouse.view', 'WAREHOUSE');
    const where = pwWhere.stock(scope);
    const [data, total] = await this.prisma.$transaction([
      this.prisma.stock.findMany({ where, select: { id: true, warehouseId: true,
        warehouseZoneId: true, productVariantId: true, quantity: true },
        orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
      this.prisma.stock.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { data, total, nextOffset: offset + data.length < total ? offset + data.length : null };
  }

  async machinePage(session: PwSession, offset = 0, limit = 50) {
    const scope = this.scope(session, 'machines.view', 'MACHINE');
    const where = pwWhere.machine(scope);
    const [data, total] = await this.prisma.$transaction([
      this.prisma.machine.findMany({ where, select: { id: true, code: true, name: true, status: true },
        orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
      this.prisma.machine.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { data, total, nextOffset: offset + data.length < total ? offset + data.length : null };
  }

  async stageMovementPage(session: PwSession, offset = 0, limit = 50) {
    const where = pwWhere.stageMovement(this.scope(session, 'production.view', 'STAGE'));
    return this.page(this.prisma.stageMovement.findMany({ where, select: {
      id: true, sourceStageId: true, destinationStageId: true, productVariantId: true,
      quantity: true, occurredAt: true,
    }, orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
    this.prisma.stageMovement.count({ where }), offset);
  }

  async defectPage(session: PwSession, offset = 0, limit = 50) {
    const where = pwWhere.defect(this.scope(session, 'production.view', 'STAGE'));
    return this.page(this.prisma.defect.findMany({ where, select: {
      id: true, productionStageId: true, employeeId: true, quantity: true,
      reason: true, detectedAt: true,
    }, orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
    this.prisma.defect.count({ where }), offset);
  }

  async runPage(session: PwSession, offset = 0, limit = 50) {
    const where = pwWhere.run(this.scope(session, 'production.view', 'MACHINE'));
    return this.page(this.prisma.productionRun.findMany({ where, select: {
      id: true, machineId: true, productVariantId: true, operatorEmployeeId: true,
      mechanicEmployeeId: true, workShiftId: true, status: true, startedAt: true, endedAt: true,
    }, orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
    this.prisma.productionRun.count({ where }), offset);
  }

  async materialStockPage(session: PwSession, offset = 0, limit = 50) {
    const where = pwWhere.materialStock(this.scope(session, 'warehouse.view', 'WAREHOUSE'));
    const page = await this.page(this.prisma.materialStock.findMany({ where, select: {
      id: true, warehouseId: true, warehouseZoneId: true, materialId: true, quantity: true, unit: true,
    }, orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
    this.prisma.materialStock.count({ where }), offset);
    return { ...page, data: page.data.map((row) => ({ ...row, quantity: row.quantity.toString() })) };
  }

  async stockMovementPage(session: PwSession, offset = 0, limit = 50) {
    const where = pwWhere.stockMovement(this.scope(session, 'warehouse.view', 'WAREHOUSE'));
    const page = await this.page(this.prisma.stockMovement.findMany({ where, select: {
      id: true, warehouseId: true, warehouseZoneId: true, itemType: true,
      movementType: true, productVariantId: true, materialId: true, quantity: true,
      unit: true, occurredAt: true,
    }, orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
    this.prisma.stockMovement.count({ where }), offset);
    return { ...page, data: page.data.map((row) => ({ ...row, quantity: row.quantity.toString() })) };
  }

  async zonePage(session: PwSession, offset = 0, limit = 50) {
    const where = pwWhere.zone(this.scope(session, 'warehouse.view', 'WAREHOUSE'));
    return this.page(this.prisma.warehouseZone.findMany({ where, select: {
      id: true, warehouseId: true, name: true,
    }, orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
    this.prisma.warehouseZone.count({ where }), offset);
  }

  async thresholdPage(session: PwSession, offset = 0, limit = 50) {
    const where = pwWhere.threshold(this.scope(session, 'warehouse.view', 'WAREHOUSE'));
    const page = await this.page(this.prisma.lowStockThreshold.findMany({ where, select: {
      id: true, warehouseId: true, materialId: true, quantity: true,
    }, orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
    this.prisma.lowStockThreshold.count({ where }), offset);
    return { ...page, data: page.data.map((row) => ({ ...row, quantity: row.quantity.toString() })) };
  }

  async assignmentPage(session: PwSession, offset = 0, limit = 50) {
    const where = pwWhere.assignment(this.scope(session, 'machines.view', 'MACHINE'));
    return this.page(this.prisma.machineMechanicAssignment.findMany({ where, select: {
      id: true, machineId: true, mechanicId: true, workShiftId: true,
      validFrom: true, validTo: true,
    }, orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
    this.prisma.machineMechanicAssignment.count({ where }), offset);
  }

  async machinePieceRatePage(session: PwSession, offset = 0, limit = 50) {
    // Rates are factory-wide master data; a machine assignment alone does not
    // justify disclosing the rate schedule.
    const machineScope = this.scope(session, 'machines.view', 'FACTORY');
    const disclosure = compilePwScope({ action: 'production.compensation.view', resource: 'FACTORY',
      tenantId: machineScope.tenantId, factoryId: machineScope.factoryId, userId: machineScope.userId,
      membershipFactoryIds: session.context.accessibleFactoryIds, bindings: session.bindings });
    const where = { tenantId: machineScope.tenantId, factoryId: machineScope.factoryId, deletedAt: null };
    const page = await this.page(this.prisma.machinePieceRate.findMany({ where, select: {
      id: true, productId: true, workRole: true, effectiveFrom: true, effectiveTo: true, amount: true,
    }, orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
    this.prisma.machinePieceRate.count({ where }), offset);
    return { ...page, data: page.data.map(({ amount, ...row }) => ({ ...row,
      compensation: disclosure.status === 'ALLOW' && disclosure.scope.kind === 'ALL'
        ? { visibility: 'visible' as const, value: { amount: amount.toString() } }
        : { visibility: 'hidden' as const },
    })) };
  }

  async workShiftLookup(session: PwSession) {
    const scope = this.scope(session, 'production.view', 'FACTORY');
    return this.prisma.workShift.findMany({ where: { tenantId: scope.tenantId,
      factoryId: scope.factoryId, deletedAt: null }, select: { id: true, code: true, name: true },
      orderBy: { code: 'asc' } });
  }

  async maintenanceTaskPage(session: PwSession, offset = 0, limit = 50) {
    const where = pwWhere.maintenanceTask(this.scope(session, 'maintenance.view', 'MACHINE'));
    return this.page(this.prisma.maintenanceTask.findMany({ where, select: {
      id: true, machineId: true, assigneeMechanicId: true, status: true,
      type: true, priority: true, dueAt: true, description: true,
    }, orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
    this.prisma.maintenanceTask.count({ where }), offset);
  }

  async warehouseSummary(session: PwSession) {
    const scope = this.scope(session, 'warehouse.view', 'WAREHOUSE');
    const [finished, materials, zones, lowStock] = await this.prisma.$transaction([
      this.prisma.stock.aggregate({ where: pwWhere.stock(scope), _sum: { quantity: true } }),
      this.prisma.materialStock.count({ where: pwWhere.materialStock(scope) }),
      this.prisma.warehouseZone.count({ where: pwWhere.zone(scope) }),
      this.prisma.lowStockThreshold.count({ where: pwWhere.threshold(scope) }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { finishedProductQuantity: String(finished._sum.quantity ?? 0),
      materialRecordCount: String(materials), warehouseZoneCount: String(zones),
      thresholdRecordCount: String(lowStock) };
  }

  /** Quantity and rate disclosure are separate scoped grants. No private model is serialized. */
  async workerActivityPage(session: PwSession, offset = 0, limit = 50) {
    const quantityScope = this.scope(session, 'production.view', 'STAGE');
    const where = pwWhere.workerActivity(quantityScope);
    const compensation = compilePwScope({ action: 'production.compensation.view', resource: 'STAGE',
      tenantId: quantityScope.tenantId, factoryId: quantityScope.factoryId,
      userId: quantityScope.userId, membershipFactoryIds: session.context.accessibleFactoryIds,
      bindings: session.bindings });
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.workerActivity.findMany({ where, select: {
        id: true, productionStageId: true, employeeId: true, quantity: true, activityDate: true,
        baseSalaryRateAmount: true, shiftPremiumAmount: true, salaryRateAmount: true,
      }, orderBy: { id: 'asc' }, skip: offset, take: Math.min(Math.max(limit, 1), 100) }),
      this.prisma.workerActivity.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const data = rows.map((row) => ({
      id: row.id, productionStageId: row.productionStageId, employeeId: row.employeeId,
      quantity: row.quantity, activityDate: row.activityDate,
      compensation: compensation.status === 'ALLOW' && pwObjectAllowed(compensation.scope, row.productionStageId)
        ? { visibility: 'visible' as const, value: {
          baseSalaryRateAmount: row.baseSalaryRateAmount.toString(),
          shiftPremiumAmount: row.shiftPremiumAmount.toString(),
          salaryRateAmount: row.salaryRateAmount.toString(),
        } } : { visibility: 'hidden' as const },
    }));
    return { data, total, nextOffset: offset + rows.length < total ? offset + rows.length : null };
  }

  async stageQuantityTotal(session: PwSession): Promise<number> {
    const scope = this.scope(session, 'production.view', 'STAGE');
    const aggregate = await this.prisma.stageInventory.aggregate({ where: pwWhere.stageInventory(scope), _sum: { quantity: true } });
    return aggregate._sum.quantity ?? 0;
  }
}
