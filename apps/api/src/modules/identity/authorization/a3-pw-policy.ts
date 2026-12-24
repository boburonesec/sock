import { Prisma } from '../../../prisma/client';
import type { A2Binding } from './a2-scoped-policy';

/** A3 target-only policy. It is never consulted by the legacy guard. */
export type PwResource = 'STAGE' | 'WAREHOUSE' | 'MACHINE' | 'FACTORY';
export type PwScope =
  | { kind: 'ALL'; tenantId: string; factoryId: string; userId: string }
  | { kind: 'SELECTED'; tenantId: string; factoryId: string; userId: string; ids: readonly string[] }
  | { kind: 'ASSIGNED'; tenantId: string; factoryId: string; userId: string; at: Date };
export type PwCompileResult =
  | { status: 'ALLOW'; scope: PwScope }
  | { status: 'DENY' | 'UNKNOWN_MAPPING' | 'UNSUPPORTED_OPERATION' };

const allowedModes: Record<PwResource, readonly string[]> = {
  STAGE: ['FACTORY_ALL', 'STAGE_SELECTED'],
  WAREHOUSE: ['FACTORY_ALL', 'WAREHOUSE_SELECTED'],
  MACHINE: ['FACTORY_ALL', 'ASSIGNED'],
  FACTORY: ['FACTORY_ALL'],
};
const actionResources: Record<string, readonly PwResource[]> = {
  'production.view': ['STAGE', 'MACHINE', 'FACTORY'],
  'production.write': ['STAGE', 'MACHINE', 'FACTORY'], // compatibility comparison only
  'production.approve': ['FACTORY'], // compatibility comparison only
  'production.movement.create': ['STAGE'],
  'production.activity.create': ['STAGE'],
  'production.defect.create': ['STAGE'],
  'production.runs.manage': ['MACHINE'],
  'production.output.receive': ['MACHINE'],
  'production.legacy_intake.create': ['FACTORY'],
  'production.shift.submit': ['FACTORY'],
  'production.shift.accept': ['FACTORY'],
  'production.compensation.view': ['STAGE', 'FACTORY'],
  'warehouse.view': ['WAREHOUSE'],
  'warehouse.write': ['WAREHOUSE'], // compatibility comparison only
  'warehouse.receipt.create': ['WAREHOUSE'],
  'warehouse.material_receipt.create': ['WAREHOUSE'],
  'warehouse.correction.create': ['WAREHOUSE'],
  'warehouse.threshold.manage': ['WAREHOUSE'],
  'machines.view': ['MACHINE', 'FACTORY'],
  'machines.write': ['MACHINE', 'FACTORY'],
  'machines.rates.manage': ['FACTORY'],
  'maintenance.view': ['MACHINE'],
  'maintenance.write': ['MACHINE'],
  'maintenance.task.assign': ['MACHINE'],
  'maintenance.task.update': ['MACHINE'],
  'quality.view': ['MACHINE', 'FACTORY'],
  'quality.write': ['MACHINE', 'FACTORY'],
  'quality.measurements.write': ['MACHINE'],
  'quality.configuration.manage': ['FACTORY'],
  'production.run.hold': ['MACHINE'],
};
export const isPwTargetAction = (key: string): boolean => Object.hasOwn(actionResources, key);
/** UX capability hints must not advertise an action with an impossible scope. */
export function isSupportedPwGrantMode(key: string, mode: string | null): boolean {
  const resources = actionResources[key];
  return !!mode && !!resources?.some((resource) => allowedModes[resource].includes(mode));
}

export function compilePwScope(input: {
  action: string; resource: PwResource; tenantId: string; factoryId: string;
  userId: string; membershipFactoryIds: readonly string[];
  bindings: readonly A2Binding[]; at?: Date;
}): PwCompileResult {
  if (!input.factoryId || !allowedModes[input.resource] ||
      !actionResources[input.action]?.includes(input.resource)) return { status: 'UNSUPPORTED_OPERATION' };
  if (!input.membershipFactoryIds.includes(input.factoryId)) return { status: 'DENY' };
  const ids = new Set<string>();
  let assigned = false;
  let unknown = false;
  for (const binding of input.bindings) {
    if (binding.roleArchived) continue;
    for (const grant of binding.grants) {
      if (grant.key !== input.action) continue;
      if (!binding.scopeKind || binding.scopeKind === 'UNKNOWN' ||
          !grant.scopeMode || grant.scopeMode === 'UNKNOWN') { unknown = true; continue; }
      const sameFactory = binding.scopeKind === 'FACTORY'
        ? binding.factoryId === input.factoryId
        : binding.scopeKind === 'LEGACY_FACTORIES'
          ? input.membershipFactoryIds.includes(input.factoryId)
          : false;
      if (!sameFactory) continue;
      if (!allowedModes[input.resource].includes(grant.scopeMode)) { unknown = true; continue; }
      if (grant.scopeMode === 'FACTORY_ALL') return { status: 'ALLOW', scope: {
        kind: 'ALL', tenantId: input.tenantId, factoryId: input.factoryId, userId: input.userId,
      } };
      if (grant.scopeMode === 'STAGE_SELECTED' && input.resource === 'STAGE')
        for (const id of binding.stageIds) ids.add(id);
      if (grant.scopeMode === 'WAREHOUSE_SELECTED' && input.resource === 'WAREHOUSE')
        for (const id of binding.warehouseIds) ids.add(id);
      if (grant.scopeMode === 'ASSIGNED' && input.resource === 'MACHINE') assigned = true;
    }
  }
  if (ids.size) return { status: 'ALLOW', scope: {
    kind: 'SELECTED', tenantId: input.tenantId, factoryId: input.factoryId,
    userId: input.userId, ids: [...ids].sort(),
  } };
  if (assigned) return { status: 'ALLOW', scope: {
    kind: 'ASSIGNED', tenantId: input.tenantId, factoryId: input.factoryId,
    userId: input.userId, at: input.at ?? new Date(),
  } };
  return { status: unknown ? 'UNKNOWN_MAPPING' : 'DENY' };
}

function stageIds(scope: PwScope): Prisma.StringFilter | string | undefined {
  return scope.kind === 'SELECTED' ? { in: [...scope.ids] } : undefined;
}
function warehouseIds(scope: PwScope): Prisma.StringFilter | string | undefined {
  return scope.kind === 'SELECTED' ? { in: [...scope.ids] } : undefined;
}
function assignedMachine(scope: Extract<PwScope, { kind: 'ASSIGNED' }>): Prisma.MachineWhereInput {
  return { assignments: { some: {
    tenantId: scope.tenantId, factoryId: scope.factoryId,
    mechanic: { status: 'ACTIVE', deletedAt: null,
      user: { id: scope.userId, tenantId: scope.tenantId, status: 'ACTIVE', deletedAt: null } },
    validFrom: { lte: scope.at }, OR: [{ validTo: null }, { validTo: { gt: scope.at } }],
  } } };
}

/** Callers use the identical where for list, count, search and detail. */
export const pwWhere = {
  stageInventory(scope: PwScope): Prisma.StageInventoryWhereInput {
    if (scope.kind === 'ASSIGNED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'SELECTED' ? { productionStageId: stageIds(scope) } : {}) };
  },
  stageMovement(scope: PwScope): Prisma.StageMovementWhereInput {
    if (scope.kind === 'ASSIGNED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'SELECTED' ? { sourceStageId: stageIds(scope) } : {}) };
  },
  workerActivity(scope: PwScope): Prisma.WorkerActivityWhereInput {
    if (scope.kind === 'ASSIGNED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'SELECTED' ? { productionStageId: stageIds(scope) } : {}) };
  },
  defect(scope: PwScope): Prisma.DefectWhereInput {
    if (scope.kind === 'ASSIGNED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'SELECTED' ? { productionStageId: stageIds(scope) } : {}) };
  },
  stock(scope: PwScope): Prisma.StockWhereInput {
    if (scope.kind === 'ASSIGNED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'SELECTED' ? { warehouseId: warehouseIds(scope) } : {}) };
  },
  materialStock(scope: PwScope): Prisma.MaterialStockWhereInput {
    if (scope.kind === 'ASSIGNED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'SELECTED' ? { warehouseId: warehouseIds(scope) } : {}) };
  },
  stockMovement(scope: PwScope): Prisma.StockMovementWhereInput {
    if (scope.kind === 'ASSIGNED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'SELECTED' ? { warehouseId: warehouseIds(scope) } : {}) };
  },
  zone(scope: PwScope): Prisma.WarehouseZoneWhereInput {
    if (scope.kind === 'ASSIGNED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, deletedAt: null, warehouse: {
      tenantId: scope.tenantId, factoryId: scope.factoryId, deletedAt: null,
      ...(scope.kind === 'SELECTED' ? { id: warehouseIds(scope) } : {}),
    } };
  },
  threshold(scope: PwScope): Prisma.LowStockThresholdWhereInput {
    if (scope.kind === 'ASSIGNED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, deletedAt: null, warehouse: {
      tenantId: scope.tenantId, factoryId: scope.factoryId, deletedAt: null,
      ...(scope.kind === 'SELECTED' ? { id: warehouseIds(scope) } : {}),
    } };
  },
  machine(scope: PwScope): Prisma.MachineWhereInput {
    if (scope.kind === 'SELECTED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId, deletedAt: null,
      ...(scope.kind === 'ASSIGNED' ? assignedMachine(scope) : {}) };
  },
  run(scope: PwScope): Prisma.ProductionRunWhereInput {
    if (scope.kind === 'SELECTED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'ASSIGNED' ? { machine: assignedMachine(scope) } : {}) };
  },
  maintenanceTask(scope: PwScope): Prisma.MaintenanceTaskWhereInput {
    if (scope.kind === 'SELECTED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'ASSIGNED' ? {
        machine: assignedMachine(scope),
        assignee: { status: 'ACTIVE', deletedAt: null,
          user: { id: scope.userId, tenantId: scope.tenantId, status: 'ACTIVE', deletedAt: null } },
      } : {}) };
  },
  warehouse(scope: PwScope): Prisma.WarehouseWhereInput {
    if (scope.kind === 'ASSIGNED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId, deletedAt: null,
      ...(scope.kind === 'SELECTED' ? { id: warehouseIds(scope) } : {}) };
  },
  assignment(scope: PwScope): Prisma.MachineMechanicAssignmentWhereInput {
    if (scope.kind === 'SELECTED') throw new Error('UNSUPPORTED_SCOPE');
    const at = scope.kind === 'ASSIGNED' ? scope.at : new Date();
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      validFrom: { lte: at },
      OR: [{ validTo: null }, { validTo: { gt: at } }],
      machine: { tenantId: scope.tenantId, factoryId: scope.factoryId, deletedAt: null },
      ...(scope.kind === 'ASSIGNED' ? { mechanic: { status: 'ACTIVE', deletedAt: null,
        user: { id: scope.userId, tenantId: scope.tenantId, status: 'ACTIVE', deletedAt: null } } } : {}) };
  },
  inspectionRound(scope: PwScope): Prisma.InspectionRoundWhereInput {
    if (scope.kind === 'SELECTED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'ASSIGNED' ? { machine: assignedMachine(scope), mechanic: {
        status: 'ACTIVE', deletedAt: null,
        user: { id: scope.userId, tenantId: scope.tenantId, status: 'ACTIVE', deletedAt: null },
      } } : {}) };
  },
  qualityIssue(scope: PwScope): Prisma.QualityIssueWhereInput {
    if (scope.kind === 'SELECTED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'ASSIGNED' ? { machine: assignedMachine(scope), mechanic: {
        status: 'ACTIVE', deletedAt: null,
        user: { id: scope.userId, tenantId: scope.tenantId, status: 'ACTIVE', deletedAt: null },
      } } : {}) };
  },
  runIntake(scope: PwScope): Prisma.ProductionRunIntakeWhereInput {
    if (scope.kind === 'SELECTED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'ASSIGNED' ? { productionRun: { machine: assignedMachine(scope) } } : {}) };
  },
  batch(scope: PwScope): Prisma.ProductionBatchWhereInput {
    if (scope.kind === 'SELECTED') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId,
      ...(scope.kind === 'ASSIGNED' ? { productionRun: { machine: assignedMachine(scope) } } : {}) };
  },
  shift(scope: PwScope): Prisma.ShiftReconciliationWhereInput {
    if (scope.kind !== 'ALL') throw new Error('UNSUPPORTED_SCOPE');
    return { tenantId: scope.tenantId, factoryId: scope.factoryId };
  },
};

export function pwObjectAllowed(scope: PwScope, id: string | null): boolean {
  if (!id) return false;
  return scope.kind === 'ALL' || (scope.kind === 'SELECTED' && scope.ids.includes(id));
}
