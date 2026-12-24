// Manual review tripwire for new monetary fields at the Production/Machine boundary.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const production = readFileSync(new URL('../src/modules/production/production.types.ts', import.meta.url), 'utf8');
const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
function block(source, start) {
  const begin = source.indexOf(start);
  assert.ok(begin >= 0, `Missing source block: ${start}`);
  const open = source.indexOf('{', begin);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(open + 1, i);
  }
  throw new Error(`Unclosed source block: ${start}`);
}
function moneyFields(source) {
  return [...source.matchAll(/^\s*([A-Za-z][A-Za-z0-9]*)\??\s*:\s*[^;\n]+/gm)]
    .map((match) => match[1]).filter((name) => /amount|rate|premium|salary|wage|pay/i.test(name)).sort();
}
function modelDecimals(name) {
  return [...block(schema, `model ${name} {`).matchAll(/^\s*([A-Za-z][A-Za-z0-9]*)\s+Decimal\b/gm)]
    .map((match) => match[1]).sort();
}
const approvedWorker = ['baseSalaryRateAmount', 'salaryRateAmount', 'shiftPremiumAmount'];
const approvedSummary = ['amount'];
assert.deepEqual(moneyFields(block(production, 'interface WorkerActivityResponse {')), approvedWorker,
  'WorkerActivityResponse monetary fields changed: manually review PW-C2 projection.');
assert.deepEqual(moneyFields(block(production, 'interface ProductionOperationsSummaryResponse {')), approvedSummary,
  'OperationsSummary monetary fields changed: manually review PW-C2 projection.');
assert.deepEqual(modelDecimals('WorkerActivity'), approvedWorker,
  'WorkerActivity Decimal fields changed: manually review PW-C2 projection.');
assert.deepEqual(modelDecimals('MachinePieceRate'), ['amount'],
  'MachinePieceRate Decimal fields changed: manually review PW-C2 projection.');
assert.deepEqual(modelDecimals('WorkShift'), ['premiumPerPiece'],
  'WorkShift Decimal fields changed: manually review shift nested projection.');
assert.ok(moneyFields(block(production.replace('  salaryRateAmount: string;',
  '  salaryRateAmount: string;\n  newBonusAmount: string;'), 'interface WorkerActivityResponse {'))
  .includes('newBonusAmount'), 'Tripwire self-test must detect added monetary DTO field.');
console.log('PW-C2 source monetary allowlist and injected-field tripwire: PASS');
