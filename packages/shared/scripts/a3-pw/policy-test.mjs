import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { read } from '../a0/source.mjs';

const path = 'apps/api/src/modules/identity/authorization/a3-pw-policy.ts';
const code = ts.transpileModule(read(path), { fileName: path,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
new Function('module', 'exports', 'require', code)(module, module.exports,
  () => { throw new Error('A3 pure policy cannot load runtime dependencies'); });
const { compilePwScope, pwWhere, pwObjectAllowed, isSupportedPwGrantMode } = module.exports;
const base = { tenantId: 'tenant', factoryId: 'factory-a', userId: 'user',
  membershipFactoryIds: ['factory-a', 'factory-b'] };
const binding = (key, mode, factoryId, ids = []) => ({
  scopeKind: 'FACTORY', factoryId, roleArchived: false,
  grants: [{ key, scopeMode: mode }], stageIds: ids, warehouseIds: ids,
});

test('PW-01/02 action, factory and scope stay in each complete binding', () => {
  const bindings = [binding('warehouse.write', 'WAREHOUSE_SELECTED', 'factory-a', ['W1']),
    binding('warehouse.view', 'WAREHOUSE_SELECTED', 'factory-a', ['W2']),
    binding('warehouse.view', 'FACTORY_ALL', 'factory-b')];
  const write = compilePwScope({ ...base, action: 'warehouse.write', resource: 'WAREHOUSE', bindings });
  assert.equal(write.status, 'ALLOW');
  assert.deepEqual(write.scope.ids, ['W1']);
  assert.deepEqual(pwWhere.stock(write.scope).warehouseId.in, ['W1']);
  assert.equal(compilePwScope({ ...base, factoryId: 'factory-b', action: 'warehouse.write', resource: 'WAREHOUSE', bindings }).status, 'DENY');
});

test('PW-04 source stage grants movement without destination inventory', () => {
  const result = compilePwScope({ ...base, action: 'production.view', resource: 'STAGE',
    bindings: [binding('production.view', 'STAGE_SELECTED', 'factory-a', ['S1'])] });
  assert.equal(result.status, 'ALLOW');
  assert.deepEqual(pwWhere.stageMovement(result.scope).sourceStageId.in, ['S1']);
  assert.deepEqual(pwWhere.stageInventory(result.scope).productionStageId.in, ['S1']);
  assert.equal(pwObjectAllowed(result.scope, 'S2'), false);
});

test('PW-12 machine ASSIGNED compiles a real active assignment relation', () => {
  const result = compilePwScope({ ...base, action: 'machines.view', resource: 'MACHINE',
    bindings: [binding('machines.view', 'ASSIGNED', 'factory-a')] });
  assert.equal(result.status, 'ALLOW');
  const where = pwWhere.machine(result.scope);
  assert.equal(where.assignments.some.mechanic.user.id, 'user');
  assert.ok(where.assignments.some.validFrom.lte instanceof Date);
  assert.equal(where.tenantId, 'tenant');
  const task = pwWhere.maintenanceTask(result.scope);
  assert.equal(task.machine.assignments.some.mechanic.user.id, 'user');
  assert.equal(task.assignee.user.id, 'user');
  assert.throws(() => pwWhere.machine({ kind: 'SELECTED', tenantId: 'tenant',
    factoryId: 'factory-a', userId: 'user', ids: ['S1'] }), /UNSUPPORTED_SCOPE/);
});

test('PW-13/20 unknown and partial stage grants never imply factory authority', () => {
  assert.equal(isSupportedPwGrantMode('production.approve', 'STAGE_SELECTED'), false);
  assert.equal(isSupportedPwGrantMode('warehouse.view', 'STAGE_SELECTED'), false);
  assert.equal(isSupportedPwGrantMode('warehouse.view', 'WAREHOUSE_SELECTED'), true);
  assert.equal(compilePwScope({ ...base, action: 'production.approve', resource: 'FACTORY',
    bindings: [binding('production.approve', 'STAGE_SELECTED', 'factory-a', ['S1'])] }).status, 'UNKNOWN_MAPPING');
  assert.equal(compilePwScope({ ...base, action: 'warehouse.write', resource: 'WAREHOUSE',
    bindings: [{ ...binding('warehouse.write', null, 'factory-a'), scopeKind: null }] }).status, 'UNKNOWN_MAPPING');
  assert.equal(compilePwScope({ ...base, action: 'warehouse.write', resource: 'WAREHOUSE',
    membershipFactoryIds: [], bindings: [binding('warehouse.write', 'FACTORY_ALL', 'factory-a')] }).status, 'DENY');
  assert.equal(compilePwScope({ ...base, action: 'warehouse.write', resource: 'STAGE',
    bindings: [binding('warehouse.write', 'STAGE_SELECTED', 'factory-a', ['S1'])] }).status, 'UNSUPPORTED_OPERATION');
});
