// Repeat-render profile: node --cpu-prof bench/profile.ts [rows]
import * as FP from '../src/node.ts';
import { doc } from './bench.ts';
const rows = +(process.argv[2] || 200);
const d = () => doc(FP, rows);
await FP.renderToBuffer(d());
const n = 200;
const t = performance.now();
for (let i = 0; i < n; i++) await FP.renderToBuffer(d());
console.log(rows, 'rows:', ((performance.now() - t) / n).toFixed(2), 'ms per render');
