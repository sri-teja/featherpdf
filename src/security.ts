// PDF Standard security handler, revision 6 (ISO 32000-2, 7.6.4).
// The host supplies cryptographic primitives. Node can keep renderSync synchronous.
import { all, concat, fail, then, type P } from './util.ts';

export interface Permissions {
  printing?: boolean | 'lowResolution' | 'highResolution';
  modifying?: boolean;
  copying?: boolean;
  annotating?: boolean;
  fillingForms?: boolean;
  contentAccessibility?: boolean;
  documentAssembly?: boolean;
}

export interface SecurityOptions {
  ownerPassword?: string;
  userPassword?: string;
  permissions?: Permissions;
}

export interface Primitives {
  random(n: number): Uint8Array;
  hash(bits: number, data: Uint8Array): P<Uint8Array>;
  cbc(key: Uint8Array, iv: Uint8Array, data: Uint8Array, pad: boolean): P<Uint8Array>;
}

export interface Protection {
  dictionary: string;
  id: string;
  encrypt(data: Uint8Array): P<Uint8Array>;
}

const hex = (b: Uint8Array) => '<' + Array.from(b, x => x.toString(16).padStart(2, '0')).join('') + '>';
const zero = new Uint8Array(16);

function flags(p: Permissions = {}) {
  // Reserved bits 7, 8 and 13–32 must be set. Bits 1 and 2 must be clear.
  let bits = -3904;
  if (p.printing) bits |= 4;
  if (p.printing === true || p.printing === 'highResolution') bits |= 2048;
  if (p.modifying) bits |= 8;
  if (p.copying) bits |= 16;
  if (p.annotating) bits |= 32;
  if (p.fillingForms) bits |= 256;
  if (p.contentAccessibility) bits |= 512;
  if (p.documentAssembly) bits |= 1024;
  return bits;
}

// Algorithm 2.B. The owner hash binds the full 48-byte user entry.
function derive(c: Primitives, password: Uint8Array, salt: Uint8Array, user: Uint8Array): P<Uint8Array> {
  const round = (k: Uint8Array, i: number): P<Uint8Array> => {
    const block = concat([password, k, user]);
    const repeated = new Uint8Array(64 * block.length);
    for (let j = 0; j < repeated.length; j += block.length) repeated.set(block, j);
    return then(c.cbc(k.subarray(0, 16), k.subarray(16, 32), repeated, false), e => {
      // 256 mod 3 = 1, so the first 128 bits mod 3 equal the byte sum mod 3.
      const choice = e.subarray(0, 16).reduce((n, x) => n + x, 0) % 3;
      return then(c.hash([256, 384, 512][choice], e), next =>
        i < 64 || e[e.length - 1] > i - 32 ? round(next, i + 1) : next.slice(0, 32));
    });
  };
  return then(c.hash(256, concat([password, salt, user])), k => round(k, 1));
}

export function protect(opts: SecurityOptions, c?: Primitives): P<Protection | undefined> {
  const { ownerPassword, userPassword, permissions } = opts;
  if (!ownerPassword && !userPassword && !permissions) return;
  if (!c) return fail('PDF encryption requires a cryptographic provider');
  if (permissions && !ownerPassword) return fail('PDF permissions require an ownerPassword');
  const encode = (value: string) => new TextEncoder().encode(value.normalize('NFKC')).slice(0, 127);
  const owner = ownerPassword ? encode(ownerPassword) : c.random(32);
  const user = encode(userPassword || '');
  if (owner.length === user.length && owner.every((v, i) => v === user[i])) return fail('Use distinct PDF owner and user passwords');
  const key = c.random(32);
  const entry = (password: Uint8Array, u: Uint8Array) => {
    const salts = c.random(16);
    return then(all([derive(c, password, salts.subarray(0, 8), u), derive(c, password, salts.subarray(8), u)]),
      ([validation, wrappingKey]) => then(c.cbc(wrappingKey, zero, key, false),
        wrapped => ({ value: concat([validation, salts]), wrapped })));
  };
  const p = flags(permissions);
  const perms = c.random(16);
  new DataView(perms.buffer, perms.byteOffset).setInt32(0, p, true);
  perms.set([255, 255, 255, 255, 84, 97, 100, 98], 4); // metadata encrypted, "adb"
  // One block of CBC with a zero IV is the ECB block required by Algorithm 10.
  return then(c.cbc(key, zero, perms, false), encrypted =>
    then(entry(user, new Uint8Array()), u => then(entry(owner, u.value), o => ({
      dictionary: '<</Filter/Standard/V 5/R 6/Length 256/CF<</StdCF<</CFM/AESV3/Length 32/AuthEvent/DocOpen>>>>/StmF/StdCF/StrF/StdCF' +
        '/P ' + p + '/U' + hex(u.value) + '/UE' + hex(u.wrapped) + '/O' + hex(o.value) + '/OE' + hex(o.wrapped) + '/Perms' + hex(encrypted) + '>>',
      id: hex(c.random(16)),
      encrypt(data: Uint8Array) {
        const iv = c.random(16);
        return then(c.cbc(key, iv, data, true), cipher => concat([iv, cipher]));
      },
    }))));
}
