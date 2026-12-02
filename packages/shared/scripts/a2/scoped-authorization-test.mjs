import assert from 'node:assert/strict';
import test from 'node:test';
import { loadService, context, nest } from '../a0/runtime.mjs';

const { evaluateA2Action, compareA2Decisions } = loadService(
  'apps/api/src/modules/identity/authorization/a2-scoped-policy.ts');
const { PermissionGuard } = loadService(
  'apps/api/src/modules/identity/authorization/permission.guard.ts');
const factory = (factoryId) => ({ kind: 'FACTORY', factoryId });
const warehouse = (factoryId, id) => ({ kind: 'WAREHOUSE', factoryId, id });
const binding = (scopeKind, factoryId, key, scopeMode = 'FACTORY_ALL', extra = {}) => ({
  scopeKind, factoryId, roleArchived: false, grants: [{ key, scopeMode }],
  stageIds: [], warehouseIds: [], ...extra,
});

test('A2-02/03: grant and scope stay in one binding; legacy multi-factory adapter uses actual memberships', () => {
  const rows = [
    binding('FACTORY', 'factory-a', 'warehouse.write'),
    binding('FACTORY', 'factory-b', 'warehouse.view'),
  ];
  assert.equal(evaluateA2Action('warehouse.write', factory('factory-b'), rows, ['factory-a', 'factory-b']), 'DENY');
  assert.equal(evaluateA2Action('warehouse.view', factory('factory-b'), rows, ['factory-a', 'factory-b']), 'ALLOW');
  assert.equal(evaluateA2Action('warehouse.write', factory('factory-a'), rows, ['factory-a', 'factory-b']), 'ALLOW');
  const adapter = binding('LEGACY_FACTORIES', null, 'warehouse.view');
  assert.equal(evaluateA2Action('warehouse.view', factory('factory-b'), [adapter], ['factory-a']), 'DENY');
  assert.equal(evaluateA2Action('warehouse.view', factory('factory-b'), [adapter], ['factory-a', 'factory-b']), 'ALLOW');
});

test('A2-04/05: null and unknown never imply factory-all; selected scope is exact', () => {
  assert.equal(evaluateA2Action('warehouse.view', factory('factory-a'),
    [binding(null, null, 'warehouse.view')], ['factory-a']), 'UNKNOWN_MAPPING');
  assert.equal(evaluateA2Action('warehouse.view', factory('factory-a'),
    [binding('FACTORY', 'factory-a', 'warehouse.view', null)], ['factory-a']), 'UNKNOWN_MAPPING');
  const selected = binding('FACTORY', 'factory-a', 'warehouse.view', 'WAREHOUSE_SELECTED',
    { warehouseIds: ['warehouse-a'] });
  assert.equal(evaluateA2Action('warehouse.view', warehouse('factory-a', 'warehouse-a'),
    [selected], ['factory-a']), 'ALLOW');
  assert.equal(evaluateA2Action('warehouse.view', warehouse('factory-a', 'warehouse-b'),
    [selected], ['factory-a']), 'DENY');
  assert.equal(evaluateA2Action('warehouse.view', warehouse('factory-b', 'warehouse-a'),
    [selected], ['factory-a', 'factory-b']), 'DENY');
});

test('A2-10/11/12/16: every comparison class is explicit', () => {
  const cases = [
    [true, 'ALLOW', true, 'MATCH_ALLOWED'], [false, 'DENY', true, 'MATCH_DENIED'],
    [false, 'ALLOW', true, 'TARGET_BROADER'], [true, 'DENY', true, 'TARGET_STRICTER'],
    [true, 'UNKNOWN_MAPPING', true, 'UNKNOWN_MAPPING'],
    [true, 'UNSUPPORTED_OPERATION', true, 'UNSUPPORTED_OPERATION'],
    [true, 'ALLOW', false, 'UNSUPPORTED_OPERATION'], [true, 'SHADOW_ERROR', true, 'SHADOW_ERROR'],
  ];
  for (const [legacy, target, covered, expected] of cases) {
    assert.equal(compareA2Decisions(legacy, target, covered), expected);
  }
});

function guardState(permissions, shadow) {
  const reflector = { getAllAndOverride: (key) => key === 'paypoq:required-permissions'
    ? ['warehouse.write'] : [] };
  const guard = new PermissionGuard(reflector, shadow);
  const requestContext = context(['Manager'], { permissions, authorizationMode: 'SHADOW' });
  const execution = { getHandler: () => function write() {}, getClass: () => class WarehouseController {},
    switchToHttp: () => ({ getRequest: () => ({ requestContext }) }) };
  return { guard, execution };
}

test('A2-10/11/18: shadow errors and broader decisions never change legacy guard outcome', async () => {
  let called = 0;
  const shadow = { observe: async () => { called++; throw new Error('shadow failure'); } };
  const allow = guardState(['warehouse.write'], shadow);
  assert.equal(allow.guard.canActivate(allow.execution), true);
  const deny = guardState([], shadow);
  assert.throws(() => deny.guard.canActivate(deny.execution), (error) => error instanceof nest.ForbiddenException);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(called, 2);
});
