// A tiny PDF reader for tests: checks the xref stream points at every object
// and returns each object's text with compressed streams expanded.
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';

export const h = (type: any, props: any, ...children: any[]) => ({ type, props: { ...props, children } });

export interface Parsed {
  objs: Map<number, string>;
  streams: Map<number, Buffer>;
  pages: number;
  all: string;
}

export const parse = (pdf: Uint8Array): Parsed => {
  const b = Buffer.from(pdf);
  const s = b.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.5\n'), 'header');
  assert.ok(s.endsWith('%%EOF\n'), 'trailer');
  const sx = +/startxref\n(\d+)\n%%EOF\n$/.exec(s)![1];
  const objs = new Map<number, string>();
  const streams = new Map<number, Buffer>();
  const readStream = (at: number) => {
    const head = /^(\d+) 0 obj\n<<(.*?)>>stream\n/s.exec(s.slice(at))!;
    const len = +/\/Length (\d+)/.exec(head[2])![1];
    const start = at + head[0].length;
    let data = b.subarray(start, start + len);
    assert.equal(s.slice(start + len, start + len + 10), '\nendstream', 'stream length');
    if (head[2].includes('/FlateDecode') && !head[2].includes('/DecodeParms')) data = inflateSync(data);
    return { id: +head[1], dict: head[2], data };
  };
  const x = readStream(sx);
  assert.match(x.dict, /\/Type\/XRef/);
  const [, w1, w2, w3] = /\/W\[(\d+) (\d+) (\d+)\]/.exec(x.dict)!.map(Number);
  const row = w1 + w2 + w3;
  const num = (o: number, n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + x.data[o + i]; return v; };
  const packed: [number, number, number][] = [];
  for (let id = 0; id * row < x.data.length; id++) {
    const t = num(id * row, w1);
    const a = num(id * row + w1, w2);
    const c = num(id * row + w1 + w2, w3);
    if (t === 1) {
      const st = readStream(a);
      assert.equal(st.id, id, `xref offset for object ${id}`);
      streams.set(id, st.data);
      objs.set(id, `<<${st.dict}>>`);
    } else if (t === 2) packed.push([id, a, c]);
  }
  for (const [id, stm, idx] of packed) {
    const raw = streams.get(stm)!.toString('latin1');
    const d = /\/N (\d+)\/First (\d+)/.exec(objs.get(stm)!)!;
    const nums = raw.slice(0, +d[2]).trim().split(/\s+/).map(Number);
    assert.equal(nums[idx * 2], id, 'object stream index');
    const from = +d[2] + nums[idx * 2 + 1];
    const to = idx * 2 + 3 < nums.length ? +d[2] + nums[idx * 2 + 3] : raw.length;
    objs.set(id, raw.slice(from, to).trim());
  }
  const all = [...objs.values()].join('\n') + '\n' + [...streams.values()].map((v) => v.toString('latin1')).join('\n');
  const pages = [...objs.values()].filter((o) => o.startsWith('<</Type/Page/')).length;
  return { objs, streams, pages, all };
};
