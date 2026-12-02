import { PERMISSION_DEFINITIONS } from '../../../common/role-permissions';

/** A2 shadow-only compiler. Each action is evaluated with one binding and its
 * own grant/scope tuple; no action from one role can borrow another role's scope. */
export type A2Resource =
  | { kind: 'FACTORY'; factoryId: string }
  | { kind: 'STAGE'; factoryId: string; id: string }
  | { kind: 'WAREHOUSE'; factoryId: string; id: string };

export type A2Grant = { key: string; scopeMode: string | null };
export type A2Binding = {
  scopeKind: string | null;
  factoryId: string | null;
  roleArchived: boolean;
  grants: A2Grant[];
  stageIds: string[];
  warehouseIds: string[];
};

export type A2TargetDecision = 'ALLOW' | 'DENY' | 'UNKNOWN_MAPPING' | 'UNSUPPORTED_OPERATION';
export type A2ShadowClassification =
  | 'MATCH_ALLOWED' | 'MATCH_DENIED' | 'TARGET_BROADER' | 'TARGET_STRICTER'
  | 'UNKNOWN_MAPPING' | 'UNSUPPORTED_OPERATION' | 'SHADOW_ERROR';

const currentKeys = new Set<string>(PERMISSION_DEFINITIONS);

export function evaluateA2Action(
  action: string,
  resource: A2Resource | null,
  bindings: A2Binding[],
  membershipFactoryIds: readonly string[],
): A2TargetDecision {
  if (!currentKeys.has(action) || !resource?.factoryId) return 'UNSUPPORTED_OPERATION';
  let unknown = false;
  for (const binding of bindings) {
    if (binding.roleArchived) continue;
    for (const grant of binding.grants) {
      if (grant.key !== action) continue;
      if (binding.scopeKind === null || binding.scopeKind === 'UNKNOWN' ||
          grant.scopeMode === null || grant.scopeMode === 'UNKNOWN') {
        unknown = true;
        continue;
      }
      // A2's LEGACY_FACTORIES adapter represents one unchanged UserRole row
      // across its actual UserFactoryAccess memberships. NULL is never ALL.
      const bindingMatchesFactory = binding.scopeKind === 'FACTORY'
        ? binding.factoryId === resource.factoryId
        : binding.scopeKind === 'LEGACY_FACTORIES'
          ? membershipFactoryIds.includes(resource.factoryId)
          : false;
      if (!bindingMatchesFactory || !membershipFactoryIds.includes(resource.factoryId)) continue;
      if (grant.scopeMode === 'FACTORY_ALL') return 'ALLOW';
      if (grant.scopeMode === 'STAGE_SELECTED' && resource.kind === 'STAGE' &&
          binding.stageIds.includes(resource.id)) return 'ALLOW';
      if (grant.scopeMode === 'WAREHOUSE_SELECTED' && resource.kind === 'WAREHOUSE' &&
          binding.warehouseIds.includes(resource.id)) return 'ALLOW';
      if ((grant.scopeMode === 'STAGE_SELECTED' && resource.kind !== 'STAGE') ||
          (grant.scopeMode === 'WAREHOUSE_SELECTED' && resource.kind !== 'WAREHOUSE')) unknown = true;
      if (!['STAGE_SELECTED', 'WAREHOUSE_SELECTED'].includes(grant.scopeMode)) unknown = true;
    }
  }
  return unknown ? 'UNKNOWN_MAPPING' : 'DENY';
}

export function compareA2Decisions(
  legacyAllowed: boolean,
  target: A2TargetDecision | 'SHADOW_ERROR',
  coverageComplete: boolean,
): A2ShadowClassification {
  if (target === 'SHADOW_ERROR') return 'SHADOW_ERROR';
  if (target === 'UNKNOWN_MAPPING') return 'UNKNOWN_MAPPING';
  if (target === 'UNSUPPORTED_OPERATION' || !coverageComplete) return 'UNSUPPORTED_OPERATION';
  if (legacyAllowed && target === 'ALLOW') return 'MATCH_ALLOWED';
  if (!legacyAllowed && target === 'DENY') return 'MATCH_DENIED';
  return target === 'ALLOW' ? 'TARGET_BROADER' : 'TARGET_STRICTER';
}
