// The PDF file writer. Every plain object goes into one compressed object
// stream and the cross-reference table is a compressed xref stream (PDF 1.5),
// so a typical page costs a few hundred bytes of structure instead of a few KB.

import type { Protection } from './security.ts';
import { all, concat, fail, latin1, then, type P } from './util.ts';

export type Deflate = (d: Uint8Array) => P<Uint8Array>;

interface Stream { d: string; b: Uint8Array; z: boolean }

const width = (n: number): number => (n < 256 ? 1 : n < 65536 ? 2 : n < 16777216 ? 3 : 4);

export class Writer {
  o: (string | Stream | undefined)[] = [undefined];

  ref(): number {
    return this.o.push(undefined) - 1;
  }

  put(body: string, id = this.ref()): number {
    this.o[id] = body;
    return id;
  }

  /** `z: false` for data that is already compressed (JPEG, PNG IDAT, cached images). */
  stream(dict: string, data: Uint8Array, z = true, id = this.ref()): number {
    this.o[id] = { d: dict, b: data, z };
    return id;
  }

  out(root: number, info: number, deflate: Deflate, protection?: Protection): P<Uint8Array> {
    const o = this.o;
    const n = o.length;
    let head = '';
    let body = '';
    const packed: number[] = [];
    const streams: [number, Stream][] = [];
    for (let i = 1; i < n; i++) {
      const x = o[i];
      // Edge and Acrobat refuse an encrypted file whose catalog sits in the encrypted object stream.
      // It is written on its own below, so it must hold no strings (they would need encrypting one by one).
      if (protection && i === root) {
        if (/[(<]/.test(String(x).replace(/<</g, ''))) fail('the catalog of an encrypted file may not hold a string; give it an object of its own');
        continue;
      }
      if (typeof x === 'string') {
        head += i + ' ' + body.length + ' ';
        body += x + ' ';
        packed.push(i);
      } else if (x) streams.push([i, x]);
    }
    const stm = n;
    streams.push([stm, { d: `/Type/ObjStm/N ${packed.length}/First ${head.length}`, b: latin1(head + body), z: true }]);

    // Strings in the object stream are protected by encrypting that stream once.
    // The encryption dictionary and cross-reference stream must remain readable.
    const encoded = streams.map(([, s]) => {
      const data = s.z ? deflate(s.b) : s.b;
      return protection ? then(data, bytes => protection.encrypt(bytes)) : data;
    });
    return then(all(encoded), (zb) => {
      const parts: Uint8Array[] = [];
      let off = 0;
      const add = (u: Uint8Array) => {
        parts.push(u);
        off += u.length;
      };
      add(latin1((protection ? '%PDF-2.0' : '%PDF-1.5') + '\n%\xe2\xe3\xcf\xd3\n'));
      const offs = new Array<number>(n + 3).fill(0);
      streams.forEach(([id, s], k) => {
        offs[id] = off;
        add(latin1(`${id} 0 obj\n<<${s.d}/Length ${zb[k].length}${s.z ? '/Filter/FlateDecode' : ''}>>stream\n`));
        add(zb[k]);
        add(latin1('\nendstream\nendobj\n'));
      });
      const enc = n + 1;
      if (protection) {
        offs[root] = off;
        add(latin1(`${root} 0 obj\n${o[root]}\nendobj\n`));
        offs[enc] = off;
        add(latin1(`${enc} 0 obj\n${protection.dictionary}\nendobj\n`));
      }
      const xref = protection ? enc + 1 : enc;
      const xoff = off;
      offs[xref] = xoff;
      const ow = width(Math.max(xoff, stm));
      const iw = width(packed.length);
      const w = 1 + ow + iw;
      const xr = new Uint8Array((xref + 1) * w);
      const row = (id: number, t: number, a: number, b: number) => {
        let p = id * w;
        xr[p] = t;
        for (let k = ow; k > 0; k--, a = Math.floor(a / 256)) xr[p + k] = a & 255;
        p += ow;
        for (let k = iw; k > 0; k--, b >>>= 8) xr[p + k] = b & 255;
      };
      for (const [id] of streams) row(id, 1, offs[id], 0);
      packed.forEach((id, k) => row(id, 2, stm, k));
      if (protection) {
        row(root, 1, offs[root], 0);
        row(enc, 1, offs[enc], 0);
      }
      row(xref, 1, xoff, 0);
      let trailer = `/Root ${root} 0 R${info ? `/Info ${info} 0 R` : ''}`;
      if (protection) trailer += `/Encrypt ${enc} 0 R/ID[${protection.id}${protection.id}]`;
      return then(deflate(xr), (zx) => {
        add(latin1(`${xref} 0 obj\n<</Type/XRef/Size ${xref + 1}/W[1 ${ow} ${iw}]${trailer}/Length ${zx.length}/Filter/FlateDecode>>stream\n`));
        add(zx);
        add(latin1(`\nendstream\nendobj\nstartxref\n${xoff}\n%%EOF\n`));
        return concat(parts);
      });
    });
  }
}
