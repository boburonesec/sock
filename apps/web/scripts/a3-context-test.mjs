import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('typescript');

const source = readFileSync(new URL('../src/lib/api/client.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022 } }).outputText;
const sandboxModule = { exports: {} };
new Function('module', 'exports', 'require', 'process', compiled)(sandboxModule, sandboxModule.exports, require, process);
const api = sandboxModule.exports;
process.env.NEXT_PUBLIC_API_URL = 'http://127.0.0.1:3001';
const a = { tenantId: 'tenant-a', user: { id: 'user-a' }, activeFactoryId: 'factory-a',
  accessV2: { authorizationRevision: '1', mode: 'SHADOW' }, roles: ['Operator'], permissions: ['warehouse.view'] };
const b = { ...a, activeFactoryId: 'factory-b' };
api.setApiSessionContext(a);
api.setApiAccessToken('a3-test-token');
const first = api.getApiContextGeneration();
let finishOld;
globalThis.fetch = () => new Promise((resolve) => { finishOld = resolve; });
const pending = api.apiClient('/warehouse/stock');
api.setApiActiveFactoryId('factory-b');
finishOld(new Response(JSON.stringify({ data: [{ warehouseId: 'factory-a' }] }),
  { headers: { 'Content-Type': 'application/json' } }));
await assert.rejects(pending, (error) => error instanceof api.StaleApiContextError);
assert.equal(api.getApiContextGeneration(), first + 1);
api.setApiSessionContext(b);
assert.equal(api.getApiContextGeneration(), first + 1, 'verified same factory does not re-fence');
globalThis.fetch = async (_url, options) => {
  assert.equal(new Headers(options.headers).get('X-Factory-Id'), 'factory-b');
  return new Response(JSON.stringify({ data: [{ warehouseId: 'factory-b' }] }),
    { headers: { 'Content-Type': 'application/json' } });
};
const fresh = await api.apiClient('/warehouse/stock');
assert.equal(fresh.data[0].warehouseId, 'factory-b');
let finishSensitive;
globalThis.fetch = () => new Promise((resolve) => { finishSensitive = resolve; });
const pendingSensitive = api.apiClient('/production/worker-activities');
api.setApiSessionContext({ ...b, accessV2: { authorizationRevision: '2', mode: 'SHADOW' } });
finishSensitive(new Response(JSON.stringify({ contractVersion: 2, data: [{ id: 'old', quantity: 3,
  compensation: { visibility: 'visible', value: { earnedAmount: '99999' } } }] }),
{ headers: { 'Content-Type': 'application/json' } }));
await assert.rejects(pendingSensitive, (error) => error instanceof api.StaleApiContextError,
  'old sensitive response cannot finish after revision change');
assert.equal(api.getApiContextGeneration(), first + 2, 'revocation revision fences cache identity');
api.setApiSessionContext(null);
assert.equal(api.getApiContextGeneration(), first + 3, 'logout fences cached data');
console.log('PASS PW-18 Web factory/revision/logout late-response fence');
