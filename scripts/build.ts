// Builds dist/: minified ESM for browsers and Node, CommonJS for require(), and types.
import { build } from 'esbuild';
import { minify } from 'terser';
import { copyFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { gzipSync, brotliCompressSync } from 'node:zlib';

const common = { bundle: true, minify: true, target: 'es2020', legalComments: 'none', logLevel: 'error' } as const;

await Promise.all([
  build({ ...common, entryPoints: { index: 'src/index.ts', 'jsx-runtime': 'src/jsx-runtime.ts', rupee: 'src/rupee.ts' }, outdir: 'dist', format: 'esm', platform: 'neutral' }),
  build({ ...common, entryPoints: { node: 'src/node.ts' }, outdir: 'dist', format: 'esm', platform: 'node' }),
  // featherpdf/react shares the main entry instead of bundling a second copy
  build({
    ...common,
    entryPoints: { react: 'src/react.ts', preview: 'src/preview.ts' },
    outdir: 'dist',
    format: 'esm',
    platform: 'neutral',
    external: ['react'],
    plugins: [
      {
        name: 'self',
        setup: (b) => {
          b.onResolve({ filter: /^\.\/index\.ts$/ }, () => ({ path: 'featherpdf', external: true }));
          b.onResolve({ filter: /^\.\/preview\.ts$/ }, (a) => (a.importer.endsWith('react.ts') ? { path: 'featherpdf/preview', external: true } : undefined));
        },
      },
    ],
  }),
  build({ ...common, entryPoints: { node: 'src/node.ts' }, outExtension: { '.js': '.cjs' }, outdir: 'dist', format: 'cjs', platform: 'node' }),
]);

// a second minifier pass: terser finds ~4% more than esbuild alone
for (const f of ['index.js', 'node.js', 'node.cjs', 'react.js', 'preview.js', 'rupee.js', 'jsx-runtime.js']) {
  const p = 'dist/' + f;
  const r = await minify(readFileSync(p, 'utf8'), { module: !f.endsWith('.cjs'), compress: { passes: 3 }, mangle: true, format: { comments: false } });
  writeFileSync(p, r.code!);
}

for (const f of ['index', 'node', 'jsx-runtime', 'common', 'react', 'rupee', 'preview']) copyFileSync(`types/${f}.d.ts`, `dist/${f}.d.ts`);

for (const f of ['index.js', 'node.js', 'react.js', 'preview.js', 'rupee.js', 'jsx-runtime.js']) {
  const b = readFileSync('dist/' + f);
  console.log(`${f.padEnd(16)} ${(statSync('dist/' + f).size / 1024).toFixed(1).padStart(5)} KB min  ${(gzipSync(b, { level: 9 }).length / 1024).toFixed(1).padStart(5)} KB gzip  ${(brotliCompressSync(b).length / 1024).toFixed(1).padStart(5)} KB brotli`);
}
