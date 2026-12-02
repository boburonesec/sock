import assert from 'node:assert/strict';
import { webTargetWorkerRows, webTargetMachineRates, webTargetEarnings } from '../../../../apps/web/src/lib/api/target-disclosure.ts';
import { nativeTargetWorkerRows, nativeTargetMachineRates, nativeTargetEarnings } from '../../../../apps/mobile/src/lib/api/target-disclosure.ts';

let passed = 0;
const check = (name, condition) => { assert.ok(condition, name); passed++; console.log(`PASS ${name}`); };
for (const [client, worker, rate, summary] of [
  ['Web', webTargetWorkerRows, webTargetMachineRates, webTargetEarnings],
  ['Native', nativeTargetWorkerRows, nativeTargetMachineRates, nativeTargetEarnings],
]) {
  const row = (compensation) => ({ contractVersion: 2, data: [{ id: 'row', quantity: 12, compensation }] });
  const hidden = worker(row({ visibility: 'hidden' }))?.[0];
  check(`${client} hidden keeps quantity and no zero`, hidden?.quantity === 12 &&
    JSON.stringify(hidden.compensation) === '{"visibility":"hidden"}');
  const visible = worker(row({ visibility: 'visible', value: {
    baseSalaryRateAmount: '0', shiftPremiumAmount: '0', salaryRateAmount: '0', earnedAmount: '0',
    extraPrivateField: 'do not copy',
  } }))?.[0];
  check(`${client} real zero stays decimal and input is allowlisted`, visible?.quantity === 12 &&
    visible.compensation.value.earnedAmount === '0' &&
    !('extraPrivateField' in visible.compensation.value));
  check(`${client} unknown tag hides without changing quantity`, worker(row({ visibility: 'later',
    value: { earnedAmount: '5000' } }))?.[0]?.compensation.visibility === 'hidden');
  check(`${client} malformed visible payload hides`, worker(row({ visibility: 'visible',
    value: { baseSalaryRateAmount: 0, shiftPremiumAmount: '0', salaryRateAmount: '0', earnedAmount: '0' } }))?.[0]?.compensation.visibility === 'hidden');
  check(`${client} wrong response version rejected`, worker({ contractVersion: 3, data: [] }) === null);
  const hiddenRate = rate({ contractVersion: 2, data: [{ id: 'rate', compensation: { visibility: 'hidden' } }] })?.[0];
  check(`${client} hidden machine rate no amount`, JSON.stringify(hiddenRate?.compensation) === '{"visibility":"hidden"}');
  const visibleRate = rate({ contractVersion: 2, data: [{ id: 'rate', compensation: {
    visibility: 'visible', value: { amount: '123.45', internal: 'private' },
  } }] })?.[0];
  check(`${client} machine rate decimal allowlist`, visibleRate?.compensation.value.amount === '123.45' &&
    !('internal' in visibleRate.compensation.value));
  const aggregate = summary({ contractVersion: 2, data: { activityQuantity: 3,
    compensation: { visibility: 'hidden', value: { earnedAmount: '999' } } } });
  check(`${client} malformed hidden aggregate cannot leak value`, aggregate?.activityQuantity === 3 &&
    JSON.stringify(aggregate.compensation) === '{"visibility":"hidden"}');
  const invalidCoverage = summary({ contractVersion: 2, data: { activityQuantity: 3,
    compensation: { visibility: 'visible', value: { earnedAmount: '17.25', coverage: 'FULL_FACTORY' } } } });
  check(`${client} unknown aggregate coverage hides total`, invalidCoverage?.compensation.visibility === 'hidden');
}
console.log(`PW-C2 Web/Native client contract assertions: ${passed}`);
