import { BadRequestException, ForbiddenException, HttpException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { Prisma } from '../../../prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestContext } from '../request-context/request-context.types';
import { ProductionService } from '../../production/production.service';
import { pwWhere, type PwScope } from './a3-pw-policy';
import { A3PwService, type PwSession } from './a3-pw.service';

/**
 * PW-C1 internal target read adapter. No production module provides this token.
 * A test-only Nest module can supply it to the existing controllers. The
 * client cannot select this path through a header, query, role or mode.
 */
export const PW_C1_TARGET_READ = 'PW_C1_TARGET_READ';
export interface PwC1ReadPort {
  read(operation: PwC1Operation, context: RequestContext, query?: Record<string, string>): Promise<unknown>;
}
export type PwC1Operation =
  | 'production.runs' | 'production.stage-inventory' | 'production.recent-movements'
  | 'production.worker-activities' | 'production.defects' | 'production.operations-summary'
  | 'production.lookups.employees' | 'production.lookups.product-variants'
  | 'production.lookups.work-shifts' | 'production.shift-reconciliations'
  | 'production.shift-reconciliations.readiness' | 'production.shift-context'
  | 'production.warehouse-handoff-stage'
  | 'warehouse.stock' | 'warehouse.material-stock' | 'warehouse.movements'
  | 'warehouse.zones' | 'warehouse.stock-summary' | 'warehouse.low-stock-thresholds'
  | 'machines.list' | 'machines.assignments' | 'machines.rates' | 'machines.tasks'
  | 'machines.rounds' | 'machines.issues' | 'machines.lookups';

type PageQuery = { id?: string; search?: string; offset: number; limit: number };
type Model = {
  findMany(args: object): Prisma.PrismaPromise<unknown[]>;
  count(args: object): Prisma.PrismaPromise<number>;
};
const label = { select: { id: true, name: true } };
const machineLabel = { select: { id: true, code: true, name: true } };
const stageLabel = { select: { id: true, name: true, sortOrder: true } };
const variantLabel = { select: { id: true, product: label, color: label, material: label, season: label } };

@Injectable()
export class PwC1ReadService implements PwC1ReadPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: A3PwService,
    private readonly production: ProductionService,
  ) {}

  private query(raw: Record<string, string> = {}): PageQuery {
    const integer = (name: 'offset' | 'limit', fallback: number) => {
      const value = raw[name];
      if (value === undefined) return fallback;
      if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)))
        throw new BadRequestException(`Invalid ${name}.`);
      return Number(value);
    };
    const offset = integer('offset', 0);
    const limit = integer('limit', 50);
    if (limit < 1 || limit > 100 || offset > 1_000_000) throw new BadRequestException('Invalid page bounds.');
    if ((raw.id !== undefined && typeof raw.id !== 'string') ||
        (raw.search !== undefined && typeof raw.search !== 'string'))
      throw new BadRequestException('Invalid search input.');
    const id = raw.id?.trim();
    const search = raw.search?.trim();
    if ((id?.length ?? 0) > 100 || (search?.length ?? 0) > 100) throw new BadRequestException('Search is too long.');
    return { id, search, offset, limit };
  }

  /** One RepeatableRead snapshot for rows and count; the same where drives both. */
  private async page(model: Model, scopeWhere: object, select: object, raw: Record<string, string> = {},
    searchWhere?: (value: string) => object) {
    const q = this.query(raw);
    if (q.search && !searchWhere) throw new BadRequestException('Search unsupported for this operation.');
    // Conjoin, never spread: a search on `machine` must not replace the
    // ASSIGNED machine relation embedded in the authorization predicate.
    const where = { AND: [scopeWhere, ...(q.id ? [{ id: q.id }] : []),
      ...(q.search && searchWhere ? [searchWhere(q.search)] : [])] };
    const [data, total] = await this.prisma.$transaction([
      model.findMany({ where, select, orderBy: { id: 'asc' }, skip: q.offset, take: q.limit }),
      model.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { data, total, nextOffset: q.offset + data.length < total ? q.offset + data.length : null };
  }

  private model(name: keyof PrismaService): Model {
    return this.prisma[name] as unknown as Model;
  }

  private factory(session: PwSession, action: string) {
    try {
      const scope = this.policy.scope(session, action, 'FACTORY');
      if (scope.kind !== 'ALL') throw new ForbiddenException('UNSUPPORTED_PARTIAL_SCOPE');
      return scope;
    } catch (error) {
      const partial = session.bindings.some((binding) => !binding.roleArchived &&
        (binding.scopeKind === 'FACTORY' ? binding.factoryId === session.context.activeFactoryId
          : binding.scopeKind === 'LEGACY_FACTORIES' &&
            session.context.accessibleFactoryIds.includes(session.context.activeFactoryId ?? '')) &&
        binding.grants.some((grant) => grant.key === action &&
          ['STAGE_SELECTED', 'WAREHOUSE_SELECTED', 'ASSIGNED'].includes(grant.scopeMode ?? '')));
      if (partial) throw new ForbiddenException('UNSUPPORTED_PARTIAL_SCOPE');
      throw error;
    }
  }

  private compensationScope(session: PwSession): PwScope | null {
    try {
      return this.policy.scope(session, 'production.compensation.view', 'STAGE');
    } catch { return null; }
  }

  private covers(base: PwScope, disclosure: PwScope | null): boolean {
    if (!disclosure || disclosure.kind === 'ASSIGNED' || base.kind === 'ASSIGNED') return false;
    if (disclosure.kind === 'ALL') return true;
    return base.kind === 'SELECTED' && base.ids.every((id) => disclosure.ids.includes(id));
  }

  async read(operation: PwC1Operation, context: RequestContext, raw: Record<string, string> = {}): Promise<unknown> {
    try { return await this.readInternal(operation, context, raw); }
    catch (error) {
      if (error instanceof HttpException && error.getStatus() >= 400 && error.getStatus() < 500)
        throw new HttpException('Target read rejected.', error.getStatus());
      // Prisma/serializer errors can contain SQL parameters or selected rates.
      // The global filter logs unknown errors verbatim, so replace them here.
      throw new InternalServerErrorException('Target read unavailable.');
    }
  }

  private async readInternal(operation: PwC1Operation, context: RequestContext,
    raw: Record<string, string>): Promise<unknown> {
    const session = await this.policy.load(context);
    const page = (model: keyof PrismaService, where: object, select: object, search?: (value: string) => object) =>
      this.page(this.model(model), where, select, raw, search);
    switch (operation) {
      case 'production.stage-inventory': {
        const scope = this.policy.scope(session, 'production.view', 'STAGE');
        return page('stageInventory', pwWhere.stageInventory(scope), {
          id: true, quantity: true, updatedAt: true, productionStage: stageLabel,
          productVariant: variantLabel,
        }, (value) => ({ productVariant: { product: { name: { contains: value, mode: 'insensitive' } } } }));
      }
      case 'production.recent-movements': {
        const scope = this.policy.scope(session, 'production.view', 'STAGE');
        return page('stageMovement', pwWhere.stageMovement(scope), {
          id: true, quantity: true, occurredAt: true, note: true,
          sourceStage: stageLabel, destinationStage: stageLabel, productVariant: variantLabel,
          // Batch workers and recorder are not disclosed by a stage grant.
        });
      }
      case 'production.worker-activities': {
        const scope = this.policy.scope(session, 'production.view', 'STAGE');
        const disclosure = this.compensationScope(session);
        const q = this.query(raw);
        if (q.search) throw new BadRequestException('Search unsupported for this operation.');
        const where: Prisma.WorkerActivityWhereInput = { AND: [pwWhere.workerActivity(scope),
          ...(q.id ? [{ id: q.id }] : [])] };
        // Money is fetched only for authorized base-page IDs, under the same
        // repeatable-read snapshot. A quantity-only request never selects it.
        const [rows, total, wages] = await this.prisma.$transaction(async (tx) => {
          const baseRows = await tx.workerActivity.findMany({ where, select: {
            id: true, productionStageId: true, employeeId: true, quantity: true, activityDate: true,
            workShiftCode: true, productionStage: stageLabel, productVariant: variantLabel,
          }, orderBy: { id: 'asc' }, skip: q.offset, take: q.limit });
          const count = await tx.workerActivity.count({ where });
          const disclosed = disclosure && baseRows.length ? await tx.workerActivity.findMany({
            where: { AND: [where, pwWhere.workerActivity(disclosure),
              { id: { in: baseRows.map((row) => row.id) } }] },
            select: { id: true, quantity: true, baseSalaryRateAmount: true,
              shiftPremiumAmount: true, salaryRateAmount: true },
          }) : [];
          return [baseRows, count, disclosed] as const;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
        const wageById = new Map(wages.map((row) => [row.id, row]));
        return { contractVersion: 2, total, nextOffset: q.offset + rows.length < total ? q.offset + rows.length : null,
          data: rows.map((row) => {
            const wage = wageById.get(row.id);
            return { id: row.id, productionStageId: row.productionStageId, employeeId: row.employeeId,
              quantity: row.quantity, activityDate: row.activityDate, workShiftCode: row.workShiftCode,
              productionStage: row.productionStage, productVariant: row.productVariant,
              compensation: wage ? { visibility: 'visible', value: {
                baseSalaryRateAmount: wage.baseSalaryRateAmount.toString(),
                shiftPremiumAmount: wage.shiftPremiumAmount.toString(),
                salaryRateAmount: wage.salaryRateAmount.toString(),
                earnedAmount: wage.salaryRateAmount.mul(wage.quantity).toString(),
              } } : { visibility: 'hidden' } };
          }) };
      }
      case 'production.defects': {
        const scope = this.policy.scope(session, 'production.view', 'STAGE');
        return page('defect', pwWhere.defect(scope), {
          id: true, quantity: true, reason: true, detectedAt: true,
          productionStage: stageLabel, productVariant: variantLabel,
          // An optional employee relation is not a blanket employee lookup.
        });
      }
      case 'production.operations-summary': {
        const scope = this.policy.scope(session, 'production.view', 'STAGE');
        const disclosure = this.compensationScope(session);
        const completeDisclosure = this.covers(scope, disclosure);
        const [inventory, activities, earnings] = await this.prisma.$transaction(async (tx) => {
          const stageRows = await tx.stageInventory.groupBy({ by: ['productionStageId'],
            where: pwWhere.stageInventory(scope), orderBy: { productionStageId: 'asc' },
            _sum: { quantity: true } });
          const activity = await tx.workerActivity.aggregate({ where: pwWhere.workerActivity(scope),
            _sum: { quantity: true }, _count: { id: true } });
          // Avoid materializing private rates or all worker rows in Node.
          // A partial disclosure never produces a misleading full-scope sum.
          const total = completeDisclosure ? await tx.$queryRaw<Array<{ total: string }>>(Prisma.sql`
            SELECT COALESCE(SUM("quantity" * "salaryRateAmount"), 0)::text AS total
            FROM "WorkerActivity" WHERE "tenantId" = ${scope.tenantId}
              AND "factoryId" = ${scope.factoryId}
              ${scope.kind === 'SELECTED' ? Prisma.sql`AND "productionStageId" IN (${Prisma.join(scope.ids)})` : Prisma.empty}
          `) : [];
          return [stageRows, activity, total] as const;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
        return { contractVersion: 2, data: { stages: inventory.map((row) => ({ stageId: row.productionStageId,
          quantity: row._sum?.quantity ?? 0 })),
          stageQuantity: inventory.reduce((sum, row) => sum + (row._sum?.quantity ?? 0), 0),
          activityQuantity: activities._sum.quantity ?? 0, activityCount: activities._count.id,
          compensation: completeDisclosure ? { visibility: 'visible', value: {
            earnedAmount: earnings[0]?.total ?? '0',
            coverage: scope.kind === 'ALL' ? 'FACTORY' : 'AUTHORIZED_BASE_SCOPE',
          } } : { visibility: 'hidden' } } };
      }
      case 'production.runs': {
        const scope = this.policy.scope(session, 'production.view', 'MACHINE');
        return page('productionRun', pwWhere.run(scope), {
          id: true, status: true, startedAt: true, endedAt: true,
          machine: machineLabel, productVariant: variantLabel, workShift: label,
          // Employee names require a separate workforce policy; IDs only.
          operatorEmployeeId: true, mechanicEmployeeId: true,
        }, (value) => ({ machine: { OR: [{ code: { contains: value, mode: 'insensitive' } },
          { name: { contains: value, mode: 'insensitive' } }] } }));
      }
      case 'production.lookups.employees': {
        const scope = this.factory(session, 'production.view');
        return { data: await this.prisma.employee.findMany({ where: { tenantId: scope.tenantId,
          factoryId: scope.factoryId, deletedAt: null, status: 'ACTIVE' },
          select: { id: true, name: true, workProfile: true }, orderBy: { name: 'asc' } }) };
      }
      case 'production.lookups.product-variants': {
        const scope = this.factory(session, 'production.view');
        return { data: await this.prisma.productVariant.findMany({ where: { tenantId: scope.tenantId,
          deletedAt: null, product: { deletedAt: null } }, select: variantLabel.select,
          orderBy: { id: 'asc' } }) };
      }
      case 'production.lookups.work-shifts': {
        const scope = this.factory(session, 'production.view');
        return { data: await this.prisma.workShift.findMany({ where: { tenantId: scope.tenantId,
          factoryId: scope.factoryId, deletedAt: null }, select: { id: true, code: true, name: true },
          orderBy: { code: 'asc' } }) };
      }
      case 'production.shift-context':
        this.factory(session, 'production.view');
        return this.production.getShiftContext(context);
      case 'production.shift-reconciliations': {
        const scope = this.factory(session, 'production.view');
        return page('shiftReconciliation', pwWhere.shift(scope), {
          id: true, workDate: true, status: true, workShift: { select: { id: true, name: true, code: true } },
          submittedAt: true, acceptedAt: true,
        });
      }
      case 'production.shift-reconciliations.readiness':
        this.factory(session, 'production.view');
        return this.production.getShiftReadiness(context, raw as never);
      case 'production.warehouse-handoff-stage':
        this.factory(session, 'production.view');
        return this.production.getWarehouseHandoffStage(context);
      case 'warehouse.stock': {
        const scope = this.policy.scope(session, 'warehouse.view', 'WAREHOUSE');
        return page('stock', pwWhere.stock(scope), { id: true, quantity: true,
          warehouse: label, warehouseZone: label, productVariant: variantLabel });
      }
      case 'warehouse.material-stock': {
        const scope = this.policy.scope(session, 'warehouse.view', 'WAREHOUSE');
        return page('materialStock', pwWhere.materialStock(scope), { id: true, quantity: true,
          unit: true, warehouse: label, warehouseZone: label, material: label });
      }
      case 'warehouse.movements': {
        const scope = this.policy.scope(session, 'warehouse.view', 'WAREHOUSE');
        return page('stockMovement', pwWhere.stockMovement(scope), { id: true, itemType: true,
          movementType: true, quantity: true, unit: true, occurredAt: true,
          warehouse: label, warehouseZone: label, productVariant: variantLabel, material: label,
          // No private before/after quantity or recorder object in the target DTO.
        });
      }
      case 'warehouse.zones': {
        const scope = this.policy.scope(session, 'warehouse.view', 'WAREHOUSE');
        return page('warehouseZone', pwWhere.zone(scope), { id: true, name: true,
          warehouse: label, _count: { select: { stocks: true, materialStocks: true } } },
        (value) => ({ name: { contains: value, mode: 'insensitive' } }));
      }
      case 'warehouse.low-stock-thresholds': {
        const scope = this.policy.scope(session, 'warehouse.view', 'WAREHOUSE');
        return page('lowStockThreshold', pwWhere.threshold(scope), { id: true, quantity: true,
          warehouse: label, material: label });
      }
      case 'warehouse.stock-summary': {
        const scope = this.policy.scope(session, 'warehouse.view', 'WAREHOUSE');
        const [stocks, materials, zones, thresholds] = await this.prisma.$transaction([
          this.prisma.stock.aggregate({ where: pwWhere.stock(scope), _sum: { quantity: true } }),
          this.prisma.materialStock.aggregate({ where: pwWhere.materialStock(scope), _sum: { quantity: true } }),
          this.prisma.warehouseZone.count({ where: pwWhere.zone(scope) }),
          this.prisma.lowStockThreshold.count({ where: pwWhere.threshold(scope) }),
        ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
        return { data: { productQuantity: stocks._sum.quantity ?? 0,
          materialQuantity: materials._sum.quantity?.toString() ?? '0',
          zoneCount: zones, thresholdCount: thresholds } };
      }
      case 'machines.list': {
        const scope = this.policy.scope(session, 'machines.view', 'MACHINE');
        return page('machine', pwWhere.machine(scope), { id: true, code: true, name: true,
          status: true, assignments: { where: pwWhere.assignment(scope),
            select: { id: true, mechanic: label, workShift: label } } },
        (value) => ({ OR: [{ code: { contains: value, mode: 'insensitive' } },
          { name: { contains: value, mode: 'insensitive' } }] }));
      }
      case 'machines.assignments': {
        const scope = this.policy.scope(session, 'machines.view', 'MACHINE');
        return page('machineMechanicAssignment', pwWhere.assignment(scope), {
          id: true, validFrom: true, validTo: true, machine: machineLabel,
          mechanic: label, workShift: label,
        });
      }
      case 'machines.rates': {
        const scope = this.factory(session, 'machines.view');
        let disclose = false;
        try { disclose = this.factory(session, 'production.compensation.view').kind === 'ALL'; }
        catch { /* no factory disclosure */ }
        const result = await page('machinePieceRate', { tenantId: scope.tenantId,
          factoryId: scope.factoryId, deletedAt: null }, {
          id: true, product: label, workRole: true, effectiveFrom: true, effectiveTo: true,
          ...(disclose ? { amount: true } : {}),
        });
        return { contractVersion: 2, total: result.total, nextOffset: result.nextOffset,
          data: result.data.map((item) => {
            const row = item as { id: string; product: { id: string; name: string };
              workRole: string; effectiveFrom: Date; effectiveTo: Date | null; amount?: Prisma.Decimal };
            return { id: row.id, product: { id: row.product.id, name: row.product.name },
              workRole: row.workRole, effectiveFrom: row.effectiveFrom, effectiveTo: row.effectiveTo,
              compensation: disclose && row.amount ? { visibility: 'visible', value: {
                amount: row.amount.toString() } } : { visibility: 'hidden' } };
          }) };
      }
      case 'machines.tasks': {
        const scope = this.policy.scope(session, 'maintenance.view', 'MACHINE');
        return page('maintenanceTask', pwWhere.maintenanceTask(scope), {
          id: true, status: true, type: true, priority: true, dueAt: true,
          description: true, machine: machineLabel, assignee: label,
        });
      }
      case 'machines.rounds': {
        const scope = this.policy.scope(session, 'quality.view', 'MACHINE');
        return page('inspectionRound', pwWhere.inspectionRound(scope), {
          id: true, status: true, scheduledAt: true, machine: machineLabel,
          productionRunId: true, mechanicEmployeeId: true,
          specification: { select: { id: true, version: true,
            metrics: { select: { id: true, code: true, displayOrder: true,
              target: true, min: true, max: true }, orderBy: { displayOrder: 'asc' } } } },
          measurements: { select: { metricId: true, value: true, isWithinRange: true } },
        });
      }
      case 'machines.issues': {
        const scope = this.policy.scope(session, 'quality.view', 'MACHINE');
        return page('qualityIssue', pwWhere.qualityIssue(scope), {
          id: true, status: true, details: true, recheckDueAt: true,
          machine: machineLabel, mechanicEmployeeId: true, productionRunId: true,
        });
      }
      case 'machines.lookups': {
        const scope = this.factory(session, 'machines.view');
        const [employees, shifts, products] = await this.prisma.$transaction([
          this.prisma.employee.findMany({ where: { tenantId: scope.tenantId,
            factoryId: scope.factoryId, status: 'ACTIVE', deletedAt: null,
            workProfile: { in: ['MECHANIC', 'MACHINE_OPERATOR'] } },
            select: { id: true, name: true, workProfile: true, workShiftId: true } }),
          this.prisma.workShift.findMany({ where: { tenantId: scope.tenantId,
            factoryId: scope.factoryId, deletedAt: null }, select: { id: true, name: true, code: true } }),
          this.prisma.product.findMany({ where: { tenantId: scope.tenantId, deletedAt: null },
            select: { id: true, name: true } }),
        ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
        return { data: { employees, shifts, products } };
      }
    }
    throw new ForbiddenException('UNSUPPORTED_OPERATION');
  }
}
