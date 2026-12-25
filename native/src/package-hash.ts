// Package content hash (build 17, validator NO-GO round):
// meta.json "contentHash" is sha256 over the canonical meta
// (the contentHash field itself excluded — a hash cannot cover
// its own value), passages.json, views/index.json, and each
// listed view file, framed as path + NUL + bytes + NUL in that
// order. scripts/package-hash.py computes the identical digest
// at publish time; fetchPackage recomputes it over the raw
// downloaded bytes and rejects a mismatch by name, so a source
// cannot promise one package in meta.json and serve another.
// Meta is included because a meta-only change (title, settings,
// chapters, theme) at an unchanged version is still a content
// change the update probe must repair. Canonical meta = JSON
// with recursively sorted keys and no whitespace, so formatting
// alone never changes the hash. Pure module (no RN imports):
// validate.py compiles and fixture-checks it against the real
// packages and the Python publisher script's definition.

/** Canonical JSON: sorted object keys, no whitespace, JS number
 * and string formatting (package-hash.py mirrors this exactly,
 * including ECMAScript number formatting). Non-finite numbers
 * and undefined object values follow JSON.stringify: dropped
 * from objects, null in arrays. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'number' ||
      typeof value === 'boolean')
    return JSON.stringify(value) ?? 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value))
    return '[' + value.map(v =>
      v === undefined ? 'null' : canonicalJson(v)).join(',') + ']';
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    const parts: string[] = [];
    for (const k of Object.keys(rec).sort()) {
      if (rec[k] === undefined) continue;
      parts.push(JSON.stringify(k) + ':' + canonicalJson(rec[k]));
    }
    return '{' + parts.join(',') + '}';
  }
  return 'null';
}

/** UTF-8 encode without TextEncoder (not guaranteed in Hermes).
 * Paired surrogates combine; a lone surrogate encodes as its
 * 3-byte CESU-8 form. Canonical meta never reaches here with a
 * raw lone surrogate — canonicalJson's JSON.stringify escapes
 * it as \udXXX, and package-hash.py's _js_string mirrors that
 * exactly (re-validation NO-GO: Python json.dumps emitted the
 * lone surrogate raw, so publisher and device hashed different
 * bytes). CESU-8 remains only for non-meta framed paths. */
export function encodeUtf8(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let cp = s.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000)
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f));
    else
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return new Uint8Array(out);
}

const SHA256_K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b,
  0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7,
  0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152,
  0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
  0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f,
  0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Streaming SHA-256 (FIPS 180-4), pure TS: RN/Hermes has no
 * guaranteed crypto digest and no new dependency is added for
 * one hash. Fixture-checked against known vectors and the real
 * package files in validate.py. */
export class Sha256 {
  private h = new Int32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  private buf = new Uint8Array(64);
  private bufLen = 0;
  private total = 0;
  private w = new Int32Array(64);

  update(data: Uint8Array): this {
    this.total += data.length;
    let at = 0;
    if (this.bufLen) {
      const take = Math.min(64 - this.bufLen, data.length);
      this.buf.set(data.subarray(0, take), this.bufLen);
      this.bufLen += take;
      at = take;
      if (this.bufLen === 64) {
        this.block(this.buf, 0);
        this.bufLen = 0;
      }
    }
    while (at + 64 <= data.length) {
      this.block(data, at);
      at += 64;
    }
    if (at < data.length) {
      this.buf.set(data.subarray(at), 0);
      this.bufLen = data.length - at;
    }
    return this;
  }

  private block(data: Uint8Array, off: number) {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = (data[j] << 24) | (data[j + 1] << 16) |
        (data[j + 2] << 8) | data[j + 3];
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^
        (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^
        (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = this.h;
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^
        ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + SHA256_K[i] + w[i]) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^
        ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    const H = this.h;
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0;
    H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0;
    H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }

  digestHex(): string {
    const bitLenHi = Math.floor(this.total / 0x20000000);
    const bitLenLo = (this.total << 3) >>> 0;
    const padLen = this.bufLen < 56
      ? 56 - this.bufLen : 120 - this.bufLen;
    const tail = new Uint8Array(padLen + 8);
    tail[0] = 0x80;
    const dv = new DataView(tail.buffer);
    dv.setUint32(padLen, bitLenHi >>> 0);
    dv.setUint32(padLen + 4, bitLenLo);
    // Feed padding without disturbing the recorded total.
    const saved = this.total;
    this.update(tail);
    this.total = saved;
    let out = '';
    for (const word of this.h)
      out += (word >>> 0).toString(16).padStart(8, '0');
    return out;
  }
}

export function sha256Hex(data: Uint8Array): string {
  return new Sha256().update(data).digestHex();
}

/** The one contentHash definition, shared by publisher script,
 * validate.py, and on-device recompute: canonical meta (hash
 * field excluded) first, then each file in the given order,
 * framed path + NUL + bytes + NUL. `files` is passages.json,
 * views/index.json, then each listed view file in index order. */
export function packageContentHash(
  rawMeta: unknown,
  files: {path: string; bytes: Uint8Array}[],
): string {
  const meta: Record<string, unknown> =
    rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)
      ? {...(rawMeta as Record<string, unknown>)} : {};
  delete meta.contentHash;
  const d = new Sha256();
  const frame = (path: string, bytes: Uint8Array) => {
    d.update(encodeUtf8(path));
    d.update(new Uint8Array([0]));
    d.update(bytes);
    d.update(new Uint8Array([0]));
  };
  frame('meta.json', encodeUtf8(canonicalJson(meta)));
  for (const f of files) frame(f.path, f.bytes);
  return d.digestHex();
}
