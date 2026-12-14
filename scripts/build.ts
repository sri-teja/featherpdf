// Builds dist/: minified ESM for browsers and Node, CommonJS for require(), and types.
import { build } from 'esbuild';
import { copyFileSync, readFileSync, statSync } from 'node:fs';
import { gzipSync, brotliCompressSync } from 'node:zlib';

const common = { bundle: true, minify: true, target: 'es2020', legalComments: 'none', logLevel: 'error' } as const;

await Promise.all([
  build({ ...common, entryPoints: { index: 'src/index.ts', 'jsx-runtime': 'src/jsx-runtime.ts' }, outdir: 'dist', format: 'esm', platform: 'neutral' }),
  build({ ...common, entryPoints: { node: 'src/node.ts' }, outdir: 'dist', format: 'esm', platform: 'node' }),
  build({ ...common, entryPoints: { node: 'src/node.ts' }, outExtension: { '.js': '.cjs' }, outdir: 'dist', format: 'cjs', platform: 'node' }),
]);

for (const f of ['index', 'node', 'jsx-runtime', 'common']) copyFileSync(`types/${f}.d.ts`, `dist/${f}.d.ts`);

for (const f of ['index.js', 'node.js', 'jsx-runtime.js']) {
  const b = readFileSync('dist/' + f);
  console.log(`${f.padEnd(16)} ${(statSync('dist/' + f).size / 1024).toFixed(1).padStart(5)} KB min  ${(gzipSync(b, { level: 9 }).length / 1024).toFixed(1).padStart(5)} KB gzip  ${(brotliCompressSync(b).length / 1024).toFixed(1).padStart(5)} KB brotli`);
}
