// New images every render (fonts stay parsed), as on a server where each
// request brings its own logo/photo: node --cpu-prof bench/profile-cold.ts
import * as FP from '../src/node.ts';
import { doc } from './bench.ts';
const rows = +(process.argv[2] || 40);
const dpi = process.argv[3] === 'nodpi' ? false : 300;
await FP.renderToBuffer(doc(FP, rows), { dpi });
const n = 40;
const t = performance.now();
for (let i = 0; i < n; i++) {
  FP.clearImageCache();
  await FP.renderToBuffer(doc(FP, rows), { dpi });
}
console.log(rows, 'rows, new images each time, dpi', dpi, ':', ((performance.now() - t) / n).toFixed(2), 'ms per render');
