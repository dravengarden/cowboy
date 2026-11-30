/** The Controller's inline-PNG rule on the Web (`still_png` in
 *  `components/server-runtime/src/widgets/images.rs`): the whole file is
 *  decoded, so a PNG the Controller refuses is refused here too. It checks
 *  the signature, every chunk's length and CRC, an `IHDR` first with a valid
 *  bit depth for its color type, no animation chunks, consecutive `IDAT`s,
 *  an `IEND`, and that the `IDAT` stream inflates (zlib header and every
 *  deflate block, each dynamic Huffman code complete: neither
 *  oversubscribed nor incomplete) to at least the image's filtered
 *  scanlines, each with a known filter type. Like the Controller's decoder
 *  it does not verify the zlib Adler-32 and does not read past `IEND`.
 *  Shared vectors: `contracts/widget-html-vectors.json`. */

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const DEPTHS: Record<number, number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ANIMATION = new Set(["acTL", "fcTL", "fdAT"]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

class Invalid extends Error {}

/** A bounded RFC 1950/1951 inflater: refuses rather than grows past `limit`. */
function inflate(data: Uint8Array, limit: number): Uint8Array {
  if (data.length < 2) throw new Invalid();
  const [cmf, flg] = [data[0] as number, data[1] as number];
  if ((cmf & 0x0f) !== 8 || cmf >> 4 > 7 || (cmf * 256 + flg) % 31 !== 0 || flg & 0x20)
    throw new Invalid();
  const out = new Uint8Array(limit);
  let length = 0;
  let position = 2 * 8;
  const bit = (): number => {
    const byte = data[position >> 3];
    if (byte === undefined) throw new Invalid();
    const value = (byte >> (position & 7)) & 1;
    position++;
    return value;
  };
  const bits = (count: number): number => {
    let value = 0;
    for (let i = 0; i < count; i++) value |= bit() << i;
    return value;
  };
  type Table = { counts: number[]; symbols: number[] };
  /** A canonical table. A dynamic block's code lengths must form a complete
   *  prefix code, as the Controller's decoder (fdeflate) requires: neither
   *  oversubscribed nor incomplete, except that a distance code may be empty
   *  or a single one-bit code. Without this check a malformed tree could
   *  still decode the branches an image uses. */
  const table = (lengths: number[], dynamic?: "code" | "distance"): Table => {
    const counts = new Array<number>(16).fill(0);
    for (const len of lengths) counts[len] = (counts[len] as number) + 1;
    counts[0] = 0;
    if (dynamic) {
      let max = 15;
      while (max > 1 && counts[max] === 0) max--;
      const tolerated =
        dynamic === "distance" &&
        (lengths.every((len) => len === 0) || (max === 1 && counts[1] === 1));
      let used = 0;
      for (let len = 1; len <= max; len++) used = used * 2 + (counts[len] as number);
      if (!tolerated && used !== 2 ** max) throw new Invalid();
    }
    const offsets = [0, 0];
    for (let len = 1; len < 15; len++)
      offsets[len + 1] = (offsets[len] as number) + (counts[len] as number);
    const symbols: number[] = [];
    lengths.forEach((len, symbol) => {
      if (len) symbols[(offsets[len] as number)++] = symbol;
    });
    return { counts, symbols };
  };
  const decode = ({ counts, symbols }: Table): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bit();
      const count = counts[len] as number;
      if (code - count < first) {
        const symbol = symbols[index + (code - first)];
        if (symbol === undefined) throw new Invalid();
        return symbol;
      }
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Invalid();
  };
  const emit = (byte: number): void => {
    if (length >= limit) throw new Invalid();
    out[length++] = byte;
  };
  const LENGTH_BASE = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
    163, 195, 227, 258,
  ];
  const LENGTH_EXTRA = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
  ];
  const DIST_BASE = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
    3073, 4097, 6145, 8193, 12289, 16385, 24577,
  ];
  const DIST_EXTRA = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13,
    13,
  ];
  const fixedLiterals = table([
    ...new Array<number>(144).fill(8),
    ...new Array<number>(112).fill(9),
    ...new Array<number>(24).fill(7),
    ...new Array<number>(8).fill(8),
  ]);
  const fixedDistances = table(new Array<number>(30).fill(5));
  let last = 0;
  while (!last) {
    last = bit();
    const type = bits(2);
    if (type === 0) {
      position = (position + 7) & ~7;
      const at = position >> 3;
      if (at + 4 > data.length) throw new Invalid();
      const len = (data[at] as number) | ((data[at + 1] as number) << 8);
      const nlen = (data[at + 2] as number) | ((data[at + 3] as number) << 8);
      if ((len ^ 0xffff) !== nlen || at + 4 + len > data.length) throw new Invalid();
      for (let i = 0; i < len; i++) emit(data[at + 4 + i] as number);
      position = (at + 4 + len) * 8;
      continue;
    }
    if (type === 3) throw new Invalid();
    let literals = fixedLiterals;
    let distances = fixedDistances;
    if (type === 2) {
      const hlit = bits(5) + 257;
      const hdist = bits(5) + 1;
      const hclen = bits(4) + 4;
      const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
      const codeLengths = new Array<number>(19).fill(0);
      for (let i = 0; i < hclen; i++) codeLengths[order[i] as number] = bits(3);
      const lengthCodes = table(codeLengths, "code");
      const lengths: number[] = [];
      while (lengths.length < hlit + hdist) {
        const symbol = decode(lengthCodes);
        if (symbol < 16) lengths.push(symbol);
        else if (symbol === 16) {
          const previous = lengths[lengths.length - 1];
          if (previous === undefined) throw new Invalid();
          lengths.push(...new Array<number>(3 + bits(2)).fill(previous));
        } else
          lengths.push(...new Array<number>(symbol === 17 ? 3 + bits(3) : 11 + bits(7)).fill(0));
      }
      if (lengths.length !== hlit + hdist || !lengths[256]) throw new Invalid();
      literals = table(lengths.slice(0, hlit), "code");
      distances = table(lengths.slice(hlit), "distance");
    }
    for (;;) {
      const symbol = decode(literals);
      if (symbol < 256) emit(symbol);
      else if (symbol === 256) break;
      else {
        const index = symbol - 257;
        if (index >= 29) throw new Invalid();
        const len = (LENGTH_BASE[index] as number) + bits(LENGTH_EXTRA[index] as number);
        const code = decode(distances);
        if (code >= 30) throw new Invalid();
        const distance = (DIST_BASE[code] as number) + bits(DIST_EXTRA[code] as number);
        if (distance > length) throw new Invalid();
        for (let i = 0; i < len; i++) emit(out[length - distance] as number);
      }
    }
  }
  return out.subarray(0, length);
}

/** Filtered scanline bytes of the image, pass by pass when interlaced. */
function scanlines(width: number, height: number, bitsPerPixel: number, interlaced: boolean) {
  const passes = interlaced
    ? [
        [0, 0, 8, 8],
        [4, 0, 8, 8],
        [0, 4, 4, 8],
        [2, 0, 4, 4],
        [0, 2, 2, 4],
        [1, 0, 2, 2],
        [0, 1, 1, 2],
      ]
    : [[0, 0, 1, 1]];
  const rows: number[] = [];
  for (const [x, y, dx, dy] of passes as [number, number, number, number][]) {
    const columns = Math.ceil((width - x) / dx);
    const count = Math.ceil((height - y) / dy);
    if (columns <= 0 || count <= 0) continue;
    const stride = 1 + Math.ceil((columns * bitsPerPixel) / 8);
    for (let row = 0; row < count; row++) rows.push(stride);
  }
  return rows;
}

/** `null` when `bytes` is a still PNG within `maxBytes` and `maxSide`, else
 *  the Controller's message for it. */
export function stillPngError(bytes: Uint8Array, maxBytes: number, maxSide: number): string | null {
  if (bytes.length === 0 || bytes.length > maxBytes) return "larger than 8 KiB";
  try {
    if (bytes.length < 8 || SIGNATURE.some((byte, i) => bytes[i] !== byte)) throw new Invalid();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 8;
    let header: {
      width: number;
      height: number;
      bitsPerPixel: number;
      interlaced: boolean;
    } | null = null;
    const idat: Uint8Array[] = [];
    let idatEnded = false;
    let ended = false;
    let animated = false;
    while (!ended) {
      if (offset + 12 > bytes.length) throw new Invalid();
      const length = view.getUint32(offset);
      if (length > 0x7fffffff || offset + 12 + length > bytes.length) throw new Invalid();
      const typeAndData = bytes.subarray(offset + 4, offset + 8 + length);
      const type = String.fromCharCode(...typeAndData.subarray(0, 4));
      const data = typeAndData.subarray(4);
      if (crc32(typeAndData) !== view.getUint32(offset + 8 + length)) throw new Invalid();
      offset += 12 + length;
      if (header === null && type !== "IHDR") throw new Invalid();
      if (ANIMATION.has(type)) animated = true;
      if (type === "IHDR") {
        if (header !== null || length !== 13) throw new Invalid();
        const fields = new DataView(data.buffer, data.byteOffset, 13);
        const [width, height] = [fields.getUint32(0), fields.getUint32(4)];
        const [depth, color] = [data[8] as number, data[9] as number];
        if (!DEPTHS[color]?.includes(depth) || data[10] !== 0 || data[11] !== 0)
          throw new Invalid();
        if ((data[12] as number) > 1 || width === 0 || height === 0) throw new Invalid();
        header = {
          width,
          height,
          bitsPerPixel: depth * (CHANNELS[color] as number),
          interlaced: data[12] === 1,
        };
      } else if (type === "IDAT") {
        if (idatEnded) throw new Invalid();
        idat.push(data);
      } else {
        if (idat.length > 0) idatEnded = true;
        if (type === "IEND") ended = true;
      }
    }
    // Like the Controller's decoder, bytes after IEND are not read.
    if (header === null || idat.length === 0) throw new Invalid();
    if (animated) return "animated PNG is not accepted";
    const { width, height } = header;
    if (width > maxSide || height > maxSide) return "larger than 256 × 256";
    const rows = scanlines(width, height, header.bitsPerPixel, header.interlaced);
    const needed = rows.reduce((sum, stride) => sum + stride, 0);
    const stream = new Uint8Array(idat.reduce((sum, chunk) => sum + chunk.length, 0));
    idat.reduce((at, chunk) => (stream.set(chunk, at), at + chunk.length), 0);
    const raw = inflate(stream, needed + 64 * 1024);
    if (raw.length < needed) throw new Invalid();
    let at = 0;
    for (const stride of rows) {
      if ((raw[at] as number) > 4) throw new Invalid();
      at += stride;
    }
    return null;
  } catch (error) {
    if (error instanceof Invalid) return "not a valid PNG";
    throw error;
  }
}
