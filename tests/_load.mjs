// Loads a TypeScript module from src/ for plain-Node tests (no bundler):
// transpiles it to CommonJS and resolves its relative imports the same way.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { createRequire } from 'node:module';

const cache = new Map();
export function load(path) {
  if (cache.has(path)) return cache.get(path);
  const src = readFileSync(path, 'utf8');
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  cache.set(path, mod.exports);
  const req = (p) => {
    if (!p.startsWith('.')) return createRequire(import.meta.url)(p);
    const base = resolve(dirname(path), p);
    return load(existsSync(base + '.ts') ? base + '.ts' : base + '.tsx');
  };
  new Function('exports', 'require', 'module', out)(mod.exports, req, mod);
  return mod.exports;
}

export function harness() {
  let pass = 0;
  let fail = 0;
  const eq = (n, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    ok ? pass++ : fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : `\n      got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`);
  };
  const done = () => {
    console.log(`\n${pass} passed, ${fail} failed`);
    return fail;
  };
  return { eq, done };
}
