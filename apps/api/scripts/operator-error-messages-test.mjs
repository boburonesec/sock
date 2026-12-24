// Static check of the operator-message translator against the built API
// (run `pnpm build` first). No database or server is needed.
//
// Guards two regressions that surfaced to Web and Native Mobile users:
//   - service sentences ("Allocation total must ...") were treated as
//     class-validator field errors and shown as "Allocation: qiymat noto‘g‘ri";
//   - Uzbek text written without the ‘ apostrophe ("Bu email bilan account
//     mavjud.") was taken for English and mangled the same way.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const {
  translateOperatorMessage,
  translateOperatorMessages,
  translateValidationConstraint,
} = require('../dist/src/common/i18n/operator-error-messages.js');

const apiRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

const MANGLED = /qiymat noto‘g‘ri/;

check('service sentences are not turned into field errors', () => {
  const cases = [
    ['Allocation total must exactly equal payment amount.', 400, 'Taqsimot jami to‘lov summasiga aniq teng bo‘lishi kerak.'],
    ['Finished product stock is not enough for Sport.', 409, '«Sport» uchun omborda tayyor mahsulot yetarli emas.'],
    ['Allocation exceeds remaining balance for order SO-20261203-1.', 409, 'Taqsimot SO-20261203-1 buyurtmaning qolgan qarzidan oshib ketdi.'],
    ['Allocation exceeds remaining balance for purchase PO-7.', 409, 'Taqsimot PO-7 xaridning qolgan qarzidan oshib ketdi.'],
    ['Only delivered orders can be returned in v1.', 409, 'Faqat yetkazilgan buyurtmani qaytarish mumkin.'],
    ['Duplicate purchase allocation is not allowed.', 400, 'Bitta xaridni ikki marta taqsimlab bo‘lmaydi.'],
    ['Source and destination stages must be different.', 409, 'Boshlang‘ich va yakuniy bosqich har xil bo‘lishi kerak.'],
  ];
  for (const [input, status, expected] of cases) {
    assert.equal(translateOperatorMessage(input, status), expected, input);
  }
});

check('status names inside messages become operator labels', () => {
  assert.equal(
    translateOperatorMessage('Expense with status PAID cannot be cancelled.', 409),
    'Xarajat to‘langan holatida — bekor qilib bo‘lmaydi.',
  );
  assert.equal(
    translateOperatorMessage('Advance with status REQUESTED cannot transition to PAID.', 409),
    'Avans so‘ralgan holatida — «to‘langan» holatiga o‘tkazib bo‘lmaydi.',
  );
  assert.equal(
    translateOperatorMessage('Order with status READY cannot be delivered.', 409),
    'Buyurtma tayyor holatida — yetkazib bo‘lmaydi.',
  );
  assert.match(
    translateOperatorMessage('Payment cannot be reversed because order SO-1 is DELIVERED. Reverse delivery/admin state first.', 409),
    /^To‘lovni bekor qilib bo‘lmaydi: SO-1 buyurtma yetkazilgan holatida/,
  );
  // Pre-existing exact entries keep their wording.
  assert.equal(
    translateOperatorMessage('Order with status CANCELLED cannot be cancelled. Return delivery first if already delivered.', 409),
    'Buyurtma allaqachon bekor qilingan.',
  );
});

check('amount labels are translated in "must be positive"', () => {
  assert.equal(translateOperatorMessage('Payment amount must be positive.', 400), 'To‘lov summasi musbat bo‘lishi kerak.');
  assert.equal(translateOperatorMessage('Unit price must be positive.', 400), 'Narx musbat bo‘lishi kerak.');
  assert.equal(translateOperatorMessage('Amount must be positive.', 400), 'Summa musbat bo‘lishi kerak.');
});

check('Uzbek text without the ‘ apostrophe is returned unchanged', () => {
  for (const message of [
    'Bu email bilan account mavjud.',
    'Stage worker kamida bitta bosqichga biriktirilishi kerak.',
    'Run faol holatda emas.',
    'Task topilmadi.',
    'Stanok, mexanik yoki smena mos emas.',
    'Idempotency key boshqa payload uchun ishlatilgan.',
    'Payrollning amaldagi hisob-kitob reviziyasi Manager tomonidan tasdiqlanmagan.',
  ]) {
    assert.equal(translateOperatorMessage(message, 409), message);
  }
});

check('class-validator messages are still translated per field', () => {
  assert.equal(translateOperatorMessage('quantity must be a positive number', 400), 'Miqdor: musbat son bo‘lishi kerak');
  assert.equal(translateOperatorMessage('workerShares.0.quantity must not be less than 1', 400), 'Miqdor: kamida 1 bo‘lishi kerak');
  assert.equal(translateValidationConstraint('email', 'email must be an email'), 'Email: to‘g‘ri email bo‘lishi kerak');
  assert.equal(translateOperatorMessages(['name should not be empty', 'amount must be a string'], 400), 'Ism: bo‘sh bo‘lmasligi kerak · Summa: matn bo‘lishi kerak');
});

check('unknown English falls back to the status message, never a fake field', () => {
  const out = translateOperatorMessage('Something unexpected happened in the ledger.', 409);
  assert.doesNotMatch(out, MANGLED);
  assert.match(out, /ziddiyat/);
});

// --- Sweep: every literal exception message in the API source --------------

function walk(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const STATUS = { BadRequest: 400, Conflict: 409, NotFound: 404, Forbidden: 403, Unauthorized: 401, UnprocessableEntity: 422 };
const EXCEPTION = /new (BadRequest|Conflict|NotFound|Forbidden|Unauthorized|UnprocessableEntity)Exception\(\s*(['`])((?:\\.|(?!\2).)*)\2/gs;
const ENGLISH_LEFT = /\b(the|is|are|must|cannot|only|with|required|allowed|found|changed|exists|provided|should)\b/i;
// Platform-operator internal A2 reconciliation messages: the 409 default is acceptable.
const INTERNAL = /a2-backfill\.service\.ts$/;

check('no API exception message reaches users mangled or half-English', () => {
  const files = walk(join(apiRoot, 'src')).filter(
    (file) => file.endsWith('.ts') && !file.endsWith('.spec.ts') && !file.includes(`${join('src', 'generated')}`) && !file.includes('i18n'),
  );
  let count = 0;
  const problems = [];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(EXCEPTION)) {
      const sample = match[3].replace(/\$\{[^}]+\}/g, (expr) =>
        /status/i.test(expr) ? 'PAID' : /label/.test(expr) ? 'Payment amount' : 'SO-1',
      );
      const out = translateOperatorMessage(sample, STATUS[match[1]]);
      count += 1;
      if (MANGLED.test(out) || (!INTERNAL.test(file) && ENGLISH_LEFT.test(out))) {
        problems.push(`${relative(apiRoot, file)}: "${sample}" → "${out}"`);
      }
    }
  }
  assert.ok(count > 200, `expected the service messages to be found, got ${count}`);
  assert.deepEqual(problems, [], problems.join('\n'));
});

console.log(`\noperator error messages: ${passed} checks passed.`);
