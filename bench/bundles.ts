// What each library adds to a browser bundle (esbuild, minified, production).
// Run: node bench/bundles.ts
import { build } from 'esbuild';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const apps: Record<string, string> = {
  'react-pdf': `import { Document, Page, View, Text, Image, Font, pdf } from '@react-pdf/renderer'; window.x = [Document, Page, View, Text, Image, Font, pdf];`,
  pdfmake: `import pdfMake from 'pdfmake/build/pdfmake'; window.x = pdfMake;`,
  'jsPDF + autotable': `import { jsPDF } from 'jspdf'; import { autoTable } from 'jspdf-autotable'; window.x = [jsPDF, autoTable];`,
  featherpdf: `import { Document, Page, View, Text, Image, Font, download } from './src/index.ts'; window.x = [Document, Page, View, Text, Image, Font, download];`,
  'featherpdf (built-in fonts only)': `import { Document, Page, View, Text, Image, download } from './src/index.ts'; window.x = [Document, Page, View, Text, Image, download];`,
};

console.log('| library | minified | gzip | brotli |\n|---|---|---|---|');
for (const [name, code] of Object.entries(apps)) {
  const r = await build({
    stdin: { contents: code, resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, minify: true, write: false, format: 'esm', platform: 'browser', target: 'es2020',
    external: ['react', 'react-dom'], // the app already has React; not counted
    define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
    logLevel: 'silent',
  });
  const b = r.outputFiles[0].contents;
  const k = (n: number) => (n / 1024).toFixed(1) + ' KB';
  console.log(`| ${name} | ${k(b.length)} | ${k(gzipSync(b, { level: 9 }).length)} | ${k(brotliCompressSync(b).length)} |`);
}
