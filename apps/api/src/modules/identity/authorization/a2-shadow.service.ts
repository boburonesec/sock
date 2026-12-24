import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { Prisma } from '../../../prisma/client';
import { RequestContext } from '../request-context/request-context.types';
import {
  A2Binding, A2ShadowClassification, compareA2Decisions, evaluateA2Action,
} from './a2-scoped-policy';
import { compilePwScope, pwObjectAllowed, pwWhere, type PwScope } from './a3-pw-policy';

export type A2ShadowObservation = {
  operationId: string;
  context: RequestContext;
  requiredAll: string[];
  requiredAny: string[];
  legacyAllowed: boolean;
  /** Bounded, untrusted lookup reference; never persisted or logged. */
  resourceId?: string;
  secondaryId?: string;
  tertiaryId?: string;
  requestedStatus?: string;
  itemType?: 'PRODUCT' | 'MATERIAL';
};

// The static catalogue has full route coverage. The Mechanic entry covers
// only the early role-name veto predicate, not task object authorization.
const EVALUABLE_A2_OPERATIONS = new Set([
  'SettingsController.getPermissions', 'MachineController.taskMechanicVeto',
  'ProductionController.getStageInventory', 'ProductionController.getWorkerActivities',
  'ProductionController.getOperationsSummary', 'MachineController.rates',
  'ProductionController.getRuns',
  'ProductionController.createStageMovement',
  'ProductionController.createRun', 'ProductionController.changeRunStatus',
  'ProductionController.createRunIntake', 'ProductionController.createBatch',
  'ProductionController.createWorkerActivity',
  'MachineController.create', 'MachineController.update',
  'MachineController.assign', 'MachineController.rate',
  'MachineController.specification', 'MachineController.activate',
  'MachineController.task', 'MachineController.updateTask',
  'MachineController.inspect', 'MachineController.slots',
  'MachineController.hold', 'MachineController.recheck', 'MachineController.resolve',
  'ProductionController.createDefect',
  'ProductionController.submitShiftReconciliation',
  'ProductionController.returnShiftReconciliation',
  'ProductionController.acceptShiftReconciliation',
  'ProductionController.configureWarehouseHandoffStage',
  'WarehouseController.createMaterialReceipt', 'WarehouseController.createStockCorrection',
  'WarehouseController.upsertLowStockThreshold',
  'WarehouseController.createFinishedProductReceipt',
  'WarehouseController.getStock', 'WarehouseController.getMaterialStock',
  'WarehouseController.getZones', 'WarehouseController.getLowStockThresholds',
  'MachineController.list',
]);
const PW_ROW_LIMIT = 101;
const PW_MUTATIONS = {
  'ProductionController.createStageMovement': { action: 'production.movement.create', resource: 'STAGE' },
  'WarehouseController.createFinishedProductReceipt': { action: 'warehouse.receipt.create', resource: 'WAREHOUSE' },
} as const;
const PW_C3B_MUTATIONS = {
  'ProductionController.createRun': { action: 'production.runs.manage', resource: 'MACHINE' },
  'ProductionController.changeRunStatus': { action: 'production.runs.manage', resource: 'MACHINE' },
  'ProductionController.createRunIntake': { action: 'production.output.receive', resource: 'MACHINE' },
  'ProductionController.createBatch': { action: 'production.legacy_intake.create', resource: 'FACTORY' },
  'ProductionController.createWorkerActivity': { action: 'production.activity.create', resource: 'STAGE' },
} as const;
const PW_C3C_MACHINE_MUTATIONS = {
  'MachineController.create': { action: 'machines.write', resource: 'FACTORY' },
  'MachineController.update': { action: 'machines.write', resource: 'MACHINE' },
  'MachineController.assign': { action: 'machines.write', resource: 'MACHINE' },
  'MachineController.rate': { action: 'machines.rates.manage', resource: 'FACTORY' },
} as const;
const PW_C3C_SPEC_MUTATIONS = {
  'MachineController.specification': { action: 'quality.configuration.manage', resource: 'FACTORY' },
  'MachineController.activate': { action: 'quality.configuration.manage', resource: 'FACTORY' },
} as const;
const PW_C3C_REMAINING_MUTATIONS = {
  'MachineController.task': { action: 'maintenance.task.assign', resource: 'MACHINE' },
  'MachineController.updateTask': { action: 'maintenance.task.update', resource: 'MACHINE' },
  'MachineController.inspect': { action: 'quality.measurements.write', resource: 'MACHINE' },
  'MachineController.slots': { action: 'quality.configuration.manage', resource: 'FACTORY' },
  'MachineController.hold': { action: 'production.run.hold', resource: 'MACHINE' },
  'MachineController.recheck': { action: 'quality.measurements.write', resource: 'MACHINE' },
  'MachineController.resolve': { action: 'quality.measurements.write', resource: 'MACHINE' },
  'ProductionController.createDefect': { action: 'production.defect.create', resource: 'STAGE' },
  'ProductionController.submitShiftReconciliation': { action: 'production.shift.submit', resource: 'FACTORY' },
  'ProductionController.returnShiftReconciliation': { action: 'production.shift.submit', resource: 'FACTORY' },
  'ProductionController.acceptShiftReconciliation': { action: 'production.shift.accept', resource: 'FACTORY' },
  'ProductionController.configureWarehouseHandoffStage': { action: 'production.approve', resource: 'FACTORY' },
  'WarehouseController.createMaterialReceipt': { action: 'warehouse.material_receipt.create', resource: 'WAREHOUSE' },
  'WarehouseController.createStockCorrection': { action: 'warehouse.correction.create', resource: 'WAREHOUSE' },
  'WarehouseController.upsertLowStockThreshold': { action: 'warehouse.threshold.manage', resource: 'WAREHOUSE' },
} as const;
const PW_READS = {
  'ProductionController.getStageInventory': { action: 'production.view', resource: 'STAGE', model: 'stageInventory' },
  'ProductionController.getWorkerActivities': { action: 'production.view', resource: 'STAGE', model: 'workerActivity' },
  'ProductionController.getOperationsSummary': { action: 'production.view', resource: 'STAGE', model: 'workerActivity' },
  'ProductionController.getRuns': { action: 'production.view', resource: 'MACHINE', model: 'run' },
  'MachineController.rates': { action: 'machines.view', resource: 'FACTORY', model: 'rate' },
  'WarehouseController.getStock': { action: 'warehouse.view', resource: 'WAREHOUSE', model: 'stock' },
  'WarehouseController.getMaterialStock': { action: 'warehouse.view', resource: 'WAREHOUSE', model: 'materialStock' },
  'WarehouseController.getZones': { action: 'warehouse.view', resource: 'WAREHOUSE', model: 'zone' },
  'WarehouseController.getLowStockThresholds': { action: 'warehouse.view', resource: 'WAREHOUSE', model: 'threshold' },
  'MachineController.list': { action: 'machines.view', resource: 'MACHINE', model: 'machine' },
} as const;

@Injectable()
export class A2ShadowService {
  private readonly logger = new Logger(A2ShadowService.name);
  private readonly timeoutMs = 300;
  private readonly maxPending = 32;
  private pendingReads = 0;
  private pendingWrites = 0;
  constructor(private readonly prisma: PrismaService) {}

  private pwIds(model: (typeof PW_READS)[keyof typeof PW_READS]['model'],
    context: RequestContext, scope?: PwScope): Prisma.PrismaPromise<Array<{ id: string }>> {
    const base = { tenantId: context.tenantId, factoryId: context.activeFactoryId! };
    const select = { id: true } as const;
    const orderBy = { id: 'asc' } as const;
    const take = PW_ROW_LIMIT;
    switch (model) {
      case 'stageInventory': return this.prisma.stageInventory.findMany({ where: scope ? pwWhere.stageInventory(scope) : base, select, orderBy, take });
      case 'workerActivity': return this.prisma.workerActivity.findMany({ where: scope ? pwWhere.workerActivity(scope) : base, select, orderBy, take });
      case 'run': return this.prisma.productionRun.findMany({ where: scope ? pwWhere.run(scope) : base, select, orderBy, take });
      case 'rate': return this.prisma.machinePieceRate.findMany({ where: { ...base, deletedAt: null }, select, orderBy, take });
      case 'stock': return this.prisma.stock.findMany({ where: scope ? pwWhere.stock(scope) : base, select, orderBy, take });
      case 'materialStock': return this.prisma.materialStock.findMany({ where: scope ? pwWhere.materialStock(scope) : base, select, orderBy, take });
      case 'zone': return this.prisma.warehouseZone.findMany({ where: scope ? pwWhere.zone(scope) : {
        tenantId: base.tenantId, deletedAt: null, warehouse: { factoryId: base.factoryId, deletedAt: null },
      }, select, orderBy, take });
      case 'threshold': return this.prisma.lowStockThreshold.findMany({ where: scope ? pwWhere.threshold(scope) : {
        tenantId: base.tenantId, deletedAt: null, warehouse: { tenantId: base.tenantId, factoryId: base.factoryId, deletedAt: null },
      }, select, orderBy, take });
      case 'machine': return this.prisma.machine.findMany({ where: scope ? pwWhere.machine(scope) : { ...base, deletedAt: null }, select, orderBy, take });
    }
  }

  /** Read-only preflight of the exact C3c resource. Positive mutable state is
   * deliberately never reported as MATCH: the write rechecks it under locks. */
  private async c3cRemainingEligible(operationId: string, input: A2ShadowObservation,
    scope: PwScope): Promise<'ALLOW' | 'DENY' | 'UNSUPPORTED_OPERATION'> {
    const id = input.resourceId;
    const base = { tenantId: scope.tenantId, factoryId: scope.factoryId };
    const machine = async (machineId: string) => !!await this.prisma.machine.findFirst({
      where: { ...pwWhere.machine(scope), id: machineId, status: 'ACTIVE' }, select: { id: true },
    });
    const zone = async (zoneId: string) => !!await this.prisma.warehouseZone.findFirst({
      where: { AND: [pwWhere.zone(scope), { id: zoneId }] }, select: { id: true },
    });
    if (operationId === 'MachineController.task') {
      if (!id || !input.secondaryId) return 'UNSUPPORTED_OPERATION';
      const [allowed, assignee] = await Promise.all([machine(id),
        this.prisma.employee.findFirst({ where: { ...base, id: input.secondaryId,
          workProfile: 'MECHANIC', status: 'ACTIVE', deletedAt: null }, select: { id: true } })]);
      return allowed && !!assignee ? 'ALLOW' : 'DENY';
    }
    if (operationId === 'MachineController.updateTask') {
      if (!id) return 'UNSUPPORTED_OPERATION';
      return await this.prisma.maintenanceTask.findFirst({ where: {
        ...pwWhere.maintenanceTask(scope), id }, select: { id: true } }) ? 'ALLOW' : 'DENY';
    }
    if (operationId === 'MachineController.inspect') {
      if (!id) return 'UNSUPPORTED_OPERATION';
      return await this.prisma.inspectionRound.findFirst({ where: {
        ...pwWhere.inspectionRound(scope), id, status: 'PENDING' }, select: { id: true } })
        ? 'ALLOW' : 'DENY';
    }
    if (['MachineController.hold', 'MachineController.recheck',
      'MachineController.resolve'].includes(operationId)) {
      if (!id) return 'UNSUPPORTED_OPERATION';
      const status = operationId === 'MachineController.recheck'
        ? { in: ['ATTENTION', 'RECHECK_DUE'] as ('ATTENTION' | 'RECHECK_DUE')[] }
        : operationId === 'MachineController.resolve' ? { not: 'RESOLVED' as const } : undefined;
      const issue = await this.prisma.qualityIssue.findFirst({ where: {
        ...pwWhere.qualityIssue(scope), id, ...(status ? { status } : {}),
      }, select: { id: true, productionRun: { select: { status: true } } } });
      return issue && (operationId !== 'MachineController.hold' ||
        issue.productionRun.status === 'RUNNING') ? 'ALLOW' : 'DENY';
    }
    if (operationId === 'MachineController.slots' ||
      operationId.endsWith('ShiftReconciliation')) {
      if (!id) return 'UNSUPPORTED_OPERATION';
      return await this.prisma.workShift.findFirst({ where: {
        ...base, id, deletedAt: null }, select: { id: true } }) ? 'ALLOW' : 'DENY';
    }
    if (operationId === 'ProductionController.createDefect') {
      if (!id) return scope.kind === 'ALL' && !!await this.prisma.factory.findFirst({
        where: { id: scope.factoryId, tenantId: scope.tenantId, deletedAt: null },
        select: { id: true } }) ? 'ALLOW' : 'DENY';
      return pwObjectAllowed(scope, id) && !!await this.prisma.productionStage.findFirst({
        where: { ...base, id, deletedAt: null }, select: { id: true } }) ? 'ALLOW' : 'DENY';
    }
    if (operationId === 'ProductionController.configureWarehouseHandoffStage') {
      if (!id) return 'UNSUPPORTED_OPERATION';
      return await this.prisma.productionStage.findFirst({ where: {
        ...base, id, deletedAt: null }, select: { id: true } }) ? 'ALLOW' : 'DENY';
    }
    if (operationId === 'WarehouseController.createMaterialReceipt' ||
      operationId === 'WarehouseController.createStockCorrection') {
      // Omitted material-receipt zone is resolved from factory configuration
      // inside the write; this observer cannot infer that mutable choice.
      if (!id) return 'UNSUPPORTED_OPERATION';
      const allowed = await zone(id);
      if (!allowed) return 'DENY';
      if (!input.secondaryId) return 'UNSUPPORTED_OPERATION';
      if (operationId === 'WarehouseController.createStockCorrection' && !input.itemType)
        return 'UNSUPPORTED_OPERATION';
      const item = input.itemType === 'PRODUCT'
        ? await this.prisma.productVariant.findFirst({ where: {
            id: input.secondaryId, tenantId: scope.tenantId, deletedAt: null,
            product: { deletedAt: null } }, select: { id: true } })
        : await this.prisma.material.findFirst({ where: {
            id: input.secondaryId, tenantId: scope.tenantId, deletedAt: null }, select: { id: true } });
      return item ? 'ALLOW' : 'DENY';
    }
    if (operationId === 'WarehouseController.upsertLowStockThreshold') {
      if (!id || !input.secondaryId) return 'UNSUPPORTED_OPERATION';
      const [warehouse, material] = await Promise.all([
        this.prisma.warehouse.findFirst({ where: { ...pwWhere.warehouse(scope), id }, select: { id: true } }),
        this.prisma.material.findFirst({ where: { id: input.secondaryId,
          tenantId: scope.tenantId, deletedAt: null }, select: { id: true } }),
      ]);
      return warehouse && material ? 'ALLOW' : 'DENY';
    }
    return 'UNSUPPORTED_OPERATION';
  }

  private async bounded<T>(kind: 'read' | 'write', fn: () => Promise<T>): Promise<T> {
    const key = kind === 'read' ? 'pendingReads' : 'pendingWrites';
    if (this[key] >= this.maxPending) throw new Error('A2_SHADOW_SATURATED');
    this[key]++;
    const work = Promise.resolve().then(fn);
    // Keep the slot occupied until the underlying DB call really settles;
    // Promise.race only bounds observation latency, it cannot cancel SQL.
    void work.then(() => { this[key]--; }, () => { this[key]--; });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([work, new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('A2_SHADOW_TIMEOUT')), this.timeoutMs);
      })]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async observe(input: A2ShadowObservation): Promise<void> {
    if (input.context.authorizationMode !== 'SHADOW') return;
    const operationId = /^[A-Za-z][A-Za-z0-9_.]{0,95}$/.test(input.operationId)
      ? input.operationId : 'UNCLASSIFIED';
    const started = Date.now();
    let readCalls = 0;
    let classification: A2ShadowClassification = 'UNSUPPORTED_OPERATION';
    let fieldClassification: A2ShadowClassification | null = null;
    let derivedClassification: A2ShadowClassification | null = null;
    let nestedClassification: A2ShadowClassification | null = null;
    let errorClass: string | null = null;
    try {
      if (EVALUABLE_A2_OPERATIONS.has(operationId) && input.context.activeFactoryId) {
        readCalls++;
        const rows = await this.bounded('read', () => this.prisma.userRole.findMany({
          where: { tenantId: input.context.tenantId, userId: input.context.userId },
          select: {
            scopeKind: true, factoryId: true,
            role: { select: { deletedAt: true, permissions: { select: {
              scopeMode: true, permission: { select: { key: true } },
            } } } },
            stageScopes: { select: { stageId: true } },
            warehouseScopes: { select: { warehouseId: true } },
          },
        }));
        const bindings: A2Binding[] = rows.map((row) => ({
          scopeKind: row.scopeKind, factoryId: row.factoryId, roleArchived: !!row.role.deletedAt,
          grants: row.role.permissions.map((grant) => ({ key: grant.permission.key, scopeMode: grant.scopeMode })),
          stageIds: row.stageScopes.map((scope) => scope.stageId),
          warehouseIds: row.warehouseScopes.map((scope) => scope.warehouseId),
        }));
        if (operationId in PW_C3C_MACHINE_MUTATIONS) {
          const operation = PW_C3C_MACHINE_MUTATIONS[operationId as keyof typeof PW_C3C_MACHINE_MUTATIONS];
          const compiled = compilePwScope({ action: operation.action, resource: operation.resource,
            tenantId: input.context.tenantId, factoryId: input.context.activeFactoryId,
            userId: input.context.userId, membershipFactoryIds: input.context.accessibleFactoryIds,
            bindings });
          if (compiled.status === 'UNKNOWN_MAPPING' || compiled.status === 'UNSUPPORTED_OPERATION')
            classification = compiled.status;
          else if (compiled.status === 'DENY')
            classification = compareA2Decisions(input.legacyAllowed, 'DENY', true);
          else if (operation.resource === 'MACHINE' && !input.resourceId)
            classification = 'UNSUPPORTED_OPERATION';
          else {
            if (!('scope' in compiled)) throw new Error('PW_SCOPE_STATE');
            const scope = compiled.scope;
            readCalls++;
            const eligible = await this.bounded('read', async () => {
              if (operationId === 'MachineController.rate') {
                if (!input.resourceId) return false;
                const [factory, product] = await Promise.all([
                  this.prisma.factory.findFirst({ where: { id: scope.factoryId,
                    tenantId: scope.tenantId, deletedAt: null }, select: { id: true } }),
                  this.prisma.product.findFirst({ where: { id: input.resourceId,
                    tenantId: scope.tenantId, deletedAt: null }, select: { id: true } }),
                ]);
                return !!factory && !!product;
              }
              if (operation.resource === 'FACTORY') return !!await this.prisma.factory.findFirst({
                where: { id: scope.factoryId, tenantId: scope.tenantId, deletedAt: null },
                select: { id: true } });
              const machine = await this.prisma.machine.findFirst({ where: {
                ...pwWhere.machine(scope), id: input.resourceId!, status: 'ACTIVE' },
                select: { id: true } });
              if (!machine || operationId !== 'MachineController.assign') return !!machine;
              if (!input.secondaryId || !input.tertiaryId) return false;
              const [shift, mechanic, ownAssignment] = await Promise.all([
                this.prisma.workShift.findFirst({ where: { id: input.secondaryId,
                  tenantId: scope.tenantId, factoryId: scope.factoryId, deletedAt: null },
                  select: { id: true } }),
                this.prisma.employee.findFirst({ where: { id: input.tertiaryId,
                  tenantId: scope.tenantId, factoryId: scope.factoryId,
                  workProfile: 'MECHANIC', status: 'ACTIVE', deletedAt: null },
                  select: { id: true } }),
                scope.kind === 'ASSIGNED' ? this.prisma.machineMechanicAssignment.findFirst({
                  where: { tenantId: scope.tenantId, factoryId: scope.factoryId,
                    machineId: machine.id, workShiftId: input.secondaryId,
                    validFrom: { lte: scope.at },
                    OR: [{ validTo: null }, { validTo: { gt: scope.at } }],
                    mechanic: { user: { id: scope.userId, status: 'ACTIVE', deletedAt: null } } },
                  select: { id: true } }) : Promise.resolve(true),
              ]);
              return !!shift && !!mechanic && !!ownAssignment;
            });
            const comparison = compareA2Decisions(input.legacyAllowed, eligible ? 'ALLOW' : 'DENY', true);
            classification = comparison === 'MATCH_ALLOWED' || comparison === 'MATCH_DENIED'
              ? 'UNSUPPORTED_OPERATION' : comparison;
          }
        } else if (operationId in PW_C3C_SPEC_MUTATIONS) {
          const operation = PW_C3C_SPEC_MUTATIONS[operationId as keyof typeof PW_C3C_SPEC_MUTATIONS];
          const compiled = compilePwScope({ action: operation.action, resource: operation.resource,
            tenantId: input.context.tenantId, factoryId: input.context.activeFactoryId,
            userId: input.context.userId, membershipFactoryIds: input.context.accessibleFactoryIds,
            bindings });
          if (compiled.status === 'UNKNOWN_MAPPING' || compiled.status === 'UNSUPPORTED_OPERATION')
            classification = compiled.status;
          else if (compiled.status === 'DENY')
            classification = compareA2Decisions(input.legacyAllowed, 'DENY', true);
          else if (!input.resourceId)
            classification = 'UNSUPPORTED_OPERATION';
          else {
            readCalls++;
            const object = await this.bounded('read', () => operationId === 'MachineController.specification'
              ? this.prisma.product.findFirst({ where: { id: input.resourceId!,
                  tenantId: input.context.tenantId, deletedAt: null }, select: { id: true } })
              : this.prisma.productMeasurementSpecification.findFirst({ where: {
                  id: input.resourceId!, tenantId: input.context.tenantId },
                  select: { id: true, factoryId: true, productId: true, status: true } }));
            if (!object) classification = compareA2Decisions(input.legacyAllowed, 'DENY', true);
            else if (operationId === 'MachineController.activate' &&
              'factoryId' in object && object.factoryId === null)
              classification = 'UNSUPPORTED_OPERATION';
            else if (operationId === 'MachineController.activate' &&
              'factoryId' in object && object.factoryId !== input.context.activeFactoryId)
              classification = compareA2Decisions(input.legacyAllowed, 'DENY', true);
            else {
              if ('productId' in object) {
                const sampledSpec = object as unknown as { productId: string; status: string };
                readCalls += 2;
                const [product, active] = await this.bounded('read', () => Promise.all([
                  this.prisma.product.findFirst({ where: { id: sampledSpec.productId,
                    tenantId: input.context.tenantId, deletedAt: null }, select: { id: true } }),
                  this.prisma.productMeasurementSpecification.findMany({ where: {
                    tenantId: input.context.tenantId, factoryId: input.context.activeFactoryId,
                    productId: sampledSpec.productId, status: 'ACTIVE' }, select: { id: true }, take: 2 }),
                ]));
                if (!product || active.length > 1 || sampledSpec.status !== 'DRAFT') {
                  classification = !product || sampledSpec.status !== 'DRAFT'
                    ? compareA2Decisions(input.legacyAllowed, 'DENY', true)
                    : 'UNSUPPORTED_OPERATION';
                } else classification = input.legacyAllowed ? 'UNSUPPORTED_OPERATION' : 'TARGET_BROADER';
              } else {
              // A positive preflight is only an untrusted mutable snapshot.
              // Draft/status, source drift and competing activation can change.
              classification = input.legacyAllowed ? 'UNSUPPORTED_OPERATION' : 'TARGET_BROADER';
              }
            }
          }
        } else if (operationId in PW_C3C_REMAINING_MUTATIONS) {
          const operation = PW_C3C_REMAINING_MUTATIONS[
            operationId as keyof typeof PW_C3C_REMAINING_MUTATIONS];
          const compiled = compilePwScope({ action: operation.action, resource: operation.resource,
            tenantId: input.context.tenantId, factoryId: input.context.activeFactoryId,
            userId: input.context.userId, membershipFactoryIds: input.context.accessibleFactoryIds,
            bindings });
          if (compiled.status === 'UNKNOWN_MAPPING' || compiled.status === 'UNSUPPORTED_OPERATION')
            classification = compiled.status;
          else if (compiled.status === 'DENY')
            classification = compareA2Decisions(input.legacyAllowed, 'DENY', true);
          else {
            if (!('scope' in compiled)) throw new Error('PW_SCOPE_STATE');
            const scope = compiled.scope;
            readCalls++;
            const eligible = await this.bounded('read', () =>
              this.c3cRemainingEligible(operationId, input, scope));
            const comparison = compareA2Decisions(input.legacyAllowed, eligible, true);
            classification = comparison === 'MATCH_ALLOWED'
              ? 'UNSUPPORTED_OPERATION' : comparison;
          }
        } else if (operationId in PW_C3B_MUTATIONS) {
          const operation = PW_C3B_MUTATIONS[operationId as keyof typeof PW_C3B_MUTATIONS];
          const compiled = compilePwScope({ action: operation.action, resource: operation.resource,
            tenantId: input.context.tenantId, factoryId: input.context.activeFactoryId,
            userId: input.context.userId, membershipFactoryIds: input.context.accessibleFactoryIds,
            bindings });
          if (compiled.status === 'UNKNOWN_MAPPING' || compiled.status === 'UNSUPPORTED_OPERATION')
            classification = compiled.status;
          else if (compiled.status === 'DENY')
            classification = compareA2Decisions(input.legacyAllowed, 'DENY', true);
          else if (operation.resource !== 'FACTORY' && (!input.resourceId || input.resourceId.length > 100))
            classification = 'UNSUPPORTED_OPERATION';
          else {
            if (!('scope' in compiled)) throw new Error('PW_SCOPE_STATE');
            const scope = compiled.scope;
            const at = new Date();
            readCalls++;
            const eligible = await this.bounded('read', async () => {
              if (operation.resource === 'FACTORY')
                return !!await this.prisma.factory.findFirst({ where: {
                  id: scope.factoryId, tenantId: scope.tenantId, deletedAt: null }, select: { id: true } });
              if (operationId === 'ProductionController.createWorkerActivity') {
                if (!input.secondaryId || !pwObjectAllowed(scope, input.resourceId!)) return false;
                const [stage, employee, assignment] = await Promise.all([
                  this.prisma.productionStage.findFirst({ where: { id: input.resourceId!,
                    tenantId: scope.tenantId, factoryId: scope.factoryId, deletedAt: null }, select: { id: true } }),
                  this.prisma.employee.findFirst({ where: { id: input.secondaryId,
                    tenantId: scope.tenantId, factoryId: scope.factoryId,
                    status: 'ACTIVE', deletedAt: null }, select: { id: true } }),
                  this.prisma.employeeStageAssignment.findFirst({ where: { employeeId: input.secondaryId,
                    productionStageId: input.resourceId!, tenantId: scope.tenantId,
                    factoryId: scope.factoryId }, select: { id: true } }),
                ]);
                return !!stage && !!employee && !!assignment;
              }
              if (operationId === 'ProductionController.createRun') {
                if (!input.secondaryId) return false;
                const machine = await this.prisma.machine.findFirst({ where: {
                  ...pwWhere.machine(scope), id: input.resourceId!, status: 'ACTIVE' }, select: { id: true } });
                if (!machine) return false;
                if (scope.kind !== 'ASSIGNED') return true;
                return !!await this.prisma.machineMechanicAssignment.findFirst({ where: {
                  tenantId: scope.tenantId, factoryId: scope.factoryId,
                  machineId: machine.id, workShiftId: input.secondaryId,
                  validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }],
                  mechanic: { status: 'ACTIVE', deletedAt: null,
                    user: { id: scope.userId, tenantId: scope.tenantId, status: 'ACTIVE', deletedAt: null } },
                }, select: { id: true } });
              }
              const run = await this.prisma.productionRun.findFirst({ where: {
                ...pwWhere.run(scope), id: input.resourceId!, machine: { status: 'ACTIVE', deletedAt: null } },
                select: { status: true, machineId: true, workShiftId: true, mechanicEmployeeId: true } });
              if (!run) return false;
              if (scope.kind === 'ASSIGNED') {
                const assignment = await this.prisma.machineMechanicAssignment.findFirst({ where: {
                  tenantId: scope.tenantId, factoryId: scope.factoryId,
                  machineId: run.machineId, workShiftId: run.workShiftId,
                  mechanicId: run.mechanicEmployeeId, validFrom: { lte: at },
                  OR: [{ validTo: null }, { validTo: { gt: at } }],
                  mechanic: { status: 'ACTIVE', deletedAt: null,
                    user: { id: scope.userId, tenantId: scope.tenantId, status: 'ACTIVE', deletedAt: null } },
                }, select: { id: true } });
                if (!assignment) return false;
              }
              if (operationId === 'ProductionController.createRunIntake') return run.status === 'RUNNING';
              const transitions: Record<string, readonly string[]> = {
                PLANNED: ['RUNNING', 'CANCELLED'], RUNNING: ['HOLD', 'STOPPED', 'COMPLETED'],
                HOLD: ['RUNNING', 'STOPPED', 'CANCELLED'], STOPPED: ['RUNNING', 'COMPLETED'],
                COMPLETED: [], CANCELLED: [],
              };
              return !!input.requestedStatus && transitions[run.status]?.includes(input.requestedStatus);
            });
            const comparison = compareA2Decisions(input.legacyAllowed, eligible ? 'ALLOW' : 'DENY', true);
            // Mutable run/assignment/employee state was only sampled. A
            // matching snapshot cannot prove the live mutation outcome.
            classification = comparison === 'MATCH_ALLOWED' || comparison === 'MATCH_DENIED'
              ? 'UNSUPPORTED_OPERATION' : comparison;
          }
        } else if (operationId in PW_MUTATIONS) {
          const operation = PW_MUTATIONS[operationId as keyof typeof PW_MUTATIONS];
          const compiled = compilePwScope({ action: operation.action, resource: operation.resource,
            tenantId: input.context.tenantId, factoryId: input.context.activeFactoryId,
            userId: input.context.userId, membershipFactoryIds: input.context.accessibleFactoryIds,
            bindings });
          if (compiled.status === 'UNKNOWN_MAPPING' || compiled.status === 'UNSUPPORTED_OPERATION')
            classification = compiled.status;
          else if (compiled.status === 'DENY')
            classification = compareA2Decisions(input.legacyAllowed, 'DENY', true);
          else if (!input.resourceId || input.resourceId.length > 100)
            classification = 'UNSUPPORTED_OPERATION';
          else {
            if (!('scope' in compiled)) throw new Error('PW_SCOPE_STATE');
            readCalls++;
            const id = input.resourceId;
            const exists = operation.resource === 'STAGE'
              ? pwObjectAllowed(compiled.scope, id) && !!await this.bounded('read', () =>
                  this.prisma.productionStage.findFirst({ where: { id,
                    tenantId: input.context.tenantId, factoryId: input.context.activeFactoryId!,
                    deletedAt: null }, select: { id: true } }))
              : !!await this.bounded('read', () => this.prisma.warehouseZone.findFirst({
                  where: { AND: [pwWhere.zone(compiled.scope), { id }] }, select: { id: true } }));
            const comparison = compareA2Decisions(input.legacyAllowed, exists ? 'ALLOW' : 'DENY', true);
            classification = comparison === 'MATCH_ALLOWED' ? 'UNSUPPORTED_OPERATION' : comparison;
          }
          // This compares authorization and resource ownership, never the
          // full business mutation or its side effects.
        } else if (operationId in PW_READS) {
          const operation = PW_READS[operationId as keyof typeof PW_READS];
          const compiled = compilePwScope({ action: operation.action, resource: operation.resource,
            tenantId: input.context.tenantId, factoryId: input.context.activeFactoryId,
            userId: input.context.userId, membershipFactoryIds: input.context.accessibleFactoryIds,
            bindings });
          if (compiled.status === 'UNKNOWN_MAPPING') classification = 'UNKNOWN_MAPPING';
          else if (compiled.status === 'UNSUPPORTED_OPERATION') classification = 'UNSUPPORTED_OPERATION';
          else if (compiled.status === 'DENY') {
            classification = compareA2Decisions(input.legacyAllowed, 'DENY', true);
            if (['workerActivity', 'rate'].includes(operation.model) && input.legacyAllowed)
              fieldClassification = 'TARGET_STRICTER';
            if (operation.model === 'run' && input.legacyAllowed) nestedClassification = 'TARGET_STRICTER';
          }
          else {
            if (!('scope' in compiled)) throw new Error('PW_SCOPE_STATE');
            const scope = compiled.scope;
            // A scoped row set is a subset of the legacy factory set. A single
            // repeatable-read snapshot prevents concurrent writes from making
            // equal cardinality look like a false match. Never log raw IDs.
            readCalls += 2;
            const [legacyRows, targetRows] = await this.bounded('read', () => this.prisma.$transaction([
              this.pwIds(operation.model, input.context),
              this.pwIds(operation.model, input.context, scope),
            ], { isolationLevel: 'RepeatableRead' }));
            if (legacyRows.length === PW_ROW_LIMIT || targetRows.length === PW_ROW_LIMIT) classification = 'UNSUPPORTED_OPERATION';
            else if (!input.legacyAllowed) classification = 'TARGET_BROADER';
            else classification = legacyRows.map((row) => row.id).join('|') === targetRows.map((row) => row.id).join('|')
              ? 'MATCH_ALLOWED' : 'TARGET_STRICTER';
            if (operation.model === 'workerActivity') {
              if (classification === 'UNSUPPORTED_OPERATION') fieldClassification = 'UNSUPPORTED_OPERATION';
              else if (!input.legacyAllowed) fieldClassification = 'UNSUPPORTED_OPERATION';
              // A matching wage field on the visible target subset is not a
              // match for the legacy response when rows were removed.
              else if (classification !== 'MATCH_ALLOWED') fieldClassification = classification;
              else if (!targetRows.length) fieldClassification = legacyRows.length ? 'TARGET_STRICTER' : 'MATCH_ALLOWED';
              else {
                const disclosure = compilePwScope({ action: 'production.compensation.view', resource: 'STAGE',
                  tenantId: input.context.tenantId, factoryId: input.context.activeFactoryId,
                  userId: input.context.userId, membershipFactoryIds: input.context.accessibleFactoryIds,
                  bindings });
                if (disclosure.status !== 'ALLOW') fieldClassification = disclosure.status === 'UNKNOWN_MAPPING'
                  ? 'UNKNOWN_MAPPING' : 'TARGET_STRICTER';
                else if (disclosure.scope.kind === 'ALL') fieldClassification = 'MATCH_ALLOWED';
                else {
                  readCalls++;
                  const activities = await this.bounded('read', () => this.prisma.workerActivity.findMany({
                    where: { ...pwWhere.workerActivity(scope), id: { in: targetRows.map((row) => row.id) } },
                    select: { productionStageId: true },
                  }));
                  fieldClassification = activities.length === targetRows.length && disclosure.scope.kind === 'SELECTED' &&
                    activities.every((row) => disclosure.scope.kind === 'SELECTED' &&
                      disclosure.scope.ids.includes(row.productionStageId)) ? 'MATCH_ALLOWED' : 'TARGET_STRICTER';
                }
              }
              if (operationId === 'ProductionController.getOperationsSummary') {
                // The target summary omits the legacy top-worker amount list and
                // adds a differently scoped aggregate. Never claim field MATCH
                // merely because both paths can see the same activity IDs.
                derivedClassification = classification === 'MATCH_ALLOWED'
                  ? targetRows.length ? 'UNSUPPORTED_OPERATION' : 'MATCH_ALLOWED' : classification;
                if (fieldClassification === 'MATCH_ALLOWED' && targetRows.length)
                  fieldClassification = 'UNSUPPORTED_OPERATION';
              } else {
                // Earned amount is a new derived field absent from legacy rows.
                derivedClassification = classification === 'MATCH_ALLOWED' && targetRows.length
                  ? fieldClassification === 'MATCH_ALLOWED' ? 'TARGET_BROADER' : 'TARGET_STRICTER'
                  : classification;
              }
            }
            if (operation.model === 'rate') {
              if (classification !== 'MATCH_ALLOWED') fieldClassification = classification;
              else if (!targetRows.length) fieldClassification = 'MATCH_ALLOWED';
              else {
                const disclosure = compilePwScope({ action: 'production.compensation.view', resource: 'FACTORY',
                  tenantId: input.context.tenantId, factoryId: input.context.activeFactoryId,
                  userId: input.context.userId, membershipFactoryIds: input.context.accessibleFactoryIds,
                  bindings });
                fieldClassification = disclosure.status === 'ALLOW' && disclosure.scope.kind === 'ALL'
                  ? 'MATCH_ALLOWED' : disclosure.status === 'UNKNOWN_MAPPING' ? 'UNKNOWN_MAPPING' : 'TARGET_STRICTER';
              }
            }
            if (operation.model === 'run') {
              nestedClassification = classification === 'MATCH_ALLOWED' && targetRows.length
                ? 'TARGET_STRICTER' : classification;
            }
            if (operationId === 'MachineController.list') {
              // Matching machine IDs do not prove nested assignment equality.
              nestedClassification = classification === 'MATCH_ALLOWED' && targetRows.length
                ? 'UNSUPPORTED_OPERATION' : classification;
            }
          }
        } else {
        const resource = { kind: 'FACTORY' as const, factoryId: input.context.activeFactoryId };
        const decisions = [...input.requiredAll, ...input.requiredAny].map((key) =>
          evaluateA2Action(key, resource, bindings, input.context.accessibleFactoryIds));
        const all = decisions.slice(0, input.requiredAll.length);
        const any = decisions.slice(input.requiredAll.length);
        const unknown = decisions.includes('UNKNOWN_MAPPING');
        const unsupported = decisions.includes('UNSUPPORTED_OPERATION');
        const proposed = unsupported ? 'UNSUPPORTED_OPERATION'
          : unknown ? 'UNKNOWN_MAPPING'
            : all.every((decision) => decision === 'ALLOW') &&
              (any.length === 0 || any.some((decision) => decision === 'ALLOW')) ? 'ALLOW' : 'DENY';
        classification = compareA2Decisions(input.legacyAllowed, proposed, true);
        }
      }
    } catch (error) {
      // Evaluation failure cannot change the guard's already computed legacy
      // decision. The class is fixed, with no SQL, employee or request data.
      classification = 'SHADOW_ERROR';
      if (fieldClassification) fieldClassification = 'SHADOW_ERROR';
      if (derivedClassification) derivedClassification = 'SHADOW_ERROR';
      if (nestedClassification) nestedClassification = 'SHADOW_ERROR';
      errorClass = error instanceof Error && error.message === 'A2_SHADOW_TIMEOUT'
        ? 'EVALUATOR_TIMEOUT' : error instanceof Error && error.message === 'A2_SHADOW_SATURATED'
          ? 'EVALUATOR_SATURATED' : 'EVALUATOR_ERROR';
    }
    const elapsed = Math.max(0, Date.now() - started);
    const write = async (id: string, value: A2ShadowClassification) => {
      await this.bounded('write', () => this.prisma.authorizationShadowStat.upsert({
        where: { tenantId_operationId_classification: {
          tenantId: input.context.tenantId, operationId: id, classification: value,
        } },
        create: { tenantId: input.context.tenantId, operationId: id, classification: value,
          observations: 1n, totalLatencyMs: BigInt(elapsed), totalQueryCount: BigInt(readCalls + 1),
          lastErrorClass: errorClass },
        update: { observations: { increment: 1 }, totalLatencyMs: { increment: BigInt(elapsed) },
          totalQueryCount: { increment: BigInt(readCalls + 1) }, lastErrorClass: errorClass },
      }));
    };
    try {
      await write(operationId, classification);
      if (fieldClassification) await write(`${operationId}.compensation`, fieldClassification);
      if (derivedClassification) await write(`${operationId}.derived-wage`, derivedClassification);
      if (nestedClassification) await write(`${operationId}.nested-compensation`, nestedClassification);
    } catch {
      this.logger.warn(`A2 shadow telemetry unavailable: op=${operationId} class=${classification}`);
    }
  }
}
