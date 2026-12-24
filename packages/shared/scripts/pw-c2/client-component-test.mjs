import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { webTargetWorkerRows } from '../../../../apps/web/src/lib/api/target-disclosure.ts';
import { nativeTargetWorkerRows } from '../../../../apps/mobile/src/lib/api/target-disclosure.ts';

const webRequire = createRequire(new URL('../../../../apps/web/package.json', import.meta.url));
const React = webRequire('react');
const server = webRequire('react-dom/server');
function component(url, native) {
  const source = readFileSync(new URL(url, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const module = { exports: {} };
  const mockedRequire = (name) => name === 'react-native' && native
    ? { Text: 'span', View: 'div' } : webRequire(name);
  new Function('require', 'module', 'exports', compiled)(mockedRequire, module, module.exports);
  return module.exports.TargetWorkerPreview;
}
for (const [name, adapter, view, native] of [
  ['Web', webTargetWorkerRows, '../../../../apps/web/src/lib/api/target-worker-preview.tsx', false],
  ['Native', nativeTargetWorkerRows, '../../../../apps/mobile/src/lib/api/target-worker-preview.tsx', true],
]) {
  const Component = component(view, native);
  const props = (compensation) => adapter({ contractVersion: 2, data: [{ id: 'row', quantity: 12, compensation }] })[0];
  const hidden = server.renderToStaticMarkup(React.createElement(Component, props({ visibility: 'hidden' })));
  assert.match(hidden, /12 dona/); assert.match(hidden, /Yashirilgan/);
  assert.doesNotMatch(hidden, /99999|0 so‘m/);
  const unknown = server.renderToStaticMarkup(React.createElement(Component,
    props({ visibility: 'future', value: { earnedAmount: '99999' } })));
  assert.match(unknown, /12 dona/); assert.match(unknown, /Yashirilgan/);
  assert.doesNotMatch(unknown, /99999/);
  const zero = server.renderToStaticMarkup(React.createElement(Component,
    props({ visibility: 'visible', value: { baseSalaryRateAmount: '0',
      shiftPremiumAmount: '0', salaryRateAmount: '0', earnedAmount: '0' } })));
  assert.match(zero, /12 dona/); assert.match(zero, /0 so‘m/);
  console.log(`PASS ${name} target component hidden/unknown/zero`);
}
