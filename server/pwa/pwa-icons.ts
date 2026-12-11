import zlib from "node:zlib";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function inRoundedRect(
  px: number,
  py: number,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): boolean {
  if (px < x || px > x + w || py < y || py > y + h) return false;
  const cx = px < x + r ? x + r : px > x + w - r ? x + w - r : px;
  const cy = py < y + r ? y + r : py > y + h - r ? y + h - r : py;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}

const iconCache = new Map<number, Buffer>();

/**
 * Generates a crisp, valid RGBA PNG app icon (zero external image dependencies)
 * representing Decision Desk's stacked paper cards in warm sage and cream.
 */
export function generateDeskIconPng(size: number): Buffer {
  const clamped = Math.max(64, Math.min(512, Math.round(size)));
  const cached = iconCache.get(clamped);
  if (cached) return cached;

  const stride = clamped * 4 + 1;
  const raw = Buffer.alloc(stride * clamped);

  // Palette: warm studio cream background, deep forest card stack, crisp accent highlight
  const bg = [248, 247, 244, 255] as const;
  const ring = [227, 223, 213, 255] as const;
  const backCard = [183, 209, 195, 255] as const;
  const midCard = [98, 150, 125, 255] as const;
  const frontCard = [34, 92, 68, 255] as const;
  const lineInk = [248, 247, 244, 255] as const;

  const s = clamped;
  const pad = s * 0.08;
  const outerR = s * 0.22;

  for (let y = 0; y < s; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter: None
    for (let x = 0; x < s; x++) {
      let col: readonly [number, number, number, number] = bg;

      // Subtle inner paper frame
      if (inRoundedRect(x, y, pad, pad, s - pad * 2, s - pad * 2, outerR)) {
        col = bg;
      } else {
        col = ring;
      }

      // Back stacked card
      if (inRoundedRect(x, y, s * 0.24, s * 0.19, s * 0.52, s * 0.15, s * 0.04)) {
        col = backCard;
      }
      // Middle stacked card
      if (inRoundedRect(x, y, s * 0.20, s * 0.29, s * 0.60, s * 0.16, s * 0.045)) {
        col = midCard;
      }
      // Front hero decision card
      if (inRoundedRect(x, y, s * 0.16, s * 0.40, s * 0.68, s * 0.41, s * 0.06)) {
        col = frontCard;
      }
      // Crisp approval lines inside front card
      if (inRoundedRect(x, y, s * 0.26, s * 0.51, s * 0.34, s * 0.045, s * 0.02)) {
        col = lineInk;
      }
      if (inRoundedRect(x, y, s * 0.26, s * 0.60, s * 0.48, s * 0.04, s * 0.02)) {
        col = backCard;
      }
      if (inRoundedRect(x, y, s * 0.26, s * 0.69, s * 0.26, s * 0.04, s * 0.02)) {
        col = backCard;
      }

      const off = rowOff + 1 + x * 4;
      raw[off] = col[0];
      raw[off + 1] = col[1];
      raw[off + 2] = col[2];
      raw[off + 3] = col[3];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(s, 0);
  ihdr.writeUInt32BE(s, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 6 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);

  iconCache.set(clamped, png);
  return png;
}
