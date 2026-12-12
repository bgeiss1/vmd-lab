// Reads GROMACS .xtc trajectories in the browser (and in Node for the tests).
// A port of the decompression in xdrfile.c (GROMACS / xdrfile library, BSD licence) by
// Frans van Hoesel and Erik Lindahl. Coordinates come back in Angstrom, as VMD shows them.
//
//   const frames = readXTC(arrayBuffer)   ->  [{ step, time, box: [9 floats, A], coords: Float32Array(3N) }]

const MAGICINTS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 10, 12, 16, 20, 25, 32, 40, 50, 64,
  80, 101, 128, 161, 203, 256, 322, 406, 512, 645, 812, 1024, 1290,
  1625, 2048, 2580, 3250, 4096, 5060, 6501, 8192, 10321, 13003,
  16384, 20642, 26007, 32768, 41285, 52015, 65536, 82570, 104031,
  131072, 165140, 208063, 262144, 330280, 416127, 524287, 660561,
  832255, 1048576, 1321122, 1664510, 2097152, 2642245, 3329021,
  4194304, 5284491, 6658042, 8388607, 10568983, 13316085, 16777216];
const FIRSTIDX = 9;

function sizeofint(size) {
  let num = 1, bits = 0;
  while (size >= num && bits < 32) { bits++; num *= 2; }
  return bits;
}

function sizeofints(sizes) {
  const bytes = [1];
  let nbytes = 1, nbits = 0;
  for (const s of sizes) {
    let tmp = 0, i;
    for (i = 0; i < nbytes; i++) {
      tmp = bytes[i] * s + tmp;
      bytes[i] = tmp & 0xff;
      tmp = Math.floor(tmp / 256);
    }
    while (tmp !== 0) { bytes[i++] = tmp & 0xff; tmp = Math.floor(tmp / 256); }
    nbytes = i;
  }
  let num = 1;
  nbytes--;
  while (bytes[nbytes] >= num) { nbits++; num *= 2; }
  return nbits + nbytes * 8;
}

class Bits {
  constructor(u8, start) { this.b = u8; this.cnt = start; this.lastbits = 0; this.lastbyte = 0; }
  get(nbits) {
    let num = 0;
    while (nbits >= 8) {
      this.lastbyte = ((this.lastbyte << 8) | this.b[this.cnt++]) & 0xffff;
      num += ((this.lastbyte >> this.lastbits) & 0xff) * 2 ** (nbits - 8);
      nbits -= 8;
    }
    if (nbits > 0) {
      if (this.lastbits < nbits) {
        this.lastbits += 8;
        this.lastbyte = ((this.lastbyte << 8) | this.b[this.cnt++]) & 0xffff;
      }
      this.lastbits -= nbits;
      num += (this.lastbyte >> this.lastbits) & ((1 << nbits) - 1);
    }
    return num;
  }
  ints(nbits, sizes, out) {
    const bytes = [];
    while (nbits > 8) { bytes.push(this.get(8)); nbits -= 8; }
    if (nbits > 0) bytes.push(this.get(nbits));
    while (bytes.length < 4) bytes.push(0);
    for (let i = 2; i > 0; i--) {
      let num = 0;
      for (let j = bytes.length - 1; j >= 0; j--) {
        num = num * 256 + bytes[j];
        const p = Math.floor(num / sizes[i]);
        bytes[j] = p;
        num -= p * sizes[i];
      }
      out[i] = num;
    }
    out[0] = bytes[0] + bytes[1] * 256 + bytes[2] * 65536 + bytes[3] * 16777216;
  }
}

function decompress(dv, u8, pos, natoms, coords) {
  const precision = dv.getFloat32(pos); pos += 4;
  const minint = [dv.getInt32(pos), dv.getInt32(pos + 4), dv.getInt32(pos + 8)]; pos += 12;
  const maxint = [dv.getInt32(pos), dv.getInt32(pos + 4), dv.getInt32(pos + 8)]; pos += 12;
  const sizeint = [maxint[0] - minint[0] + 1, maxint[1] - minint[1] + 1, maxint[2] - minint[2] + 1];
  let bitsize = 0;
  const bitsizeint = [0, 0, 0];
  if ((sizeint[0] | sizeint[1] | sizeint[2]) > 0xffffff) {
    for (let k = 0; k < 3; k++) bitsizeint[k] = sizeofint(sizeint[k]);
  } else {
    bitsize = sizeofints(sizeint);
  }
  let smallidx = dv.getInt32(pos); pos += 4;
  let smaller = Math.floor(MAGICINTS[Math.max(FIRSTIDX, smallidx - 1)] / 2);
  let smallnum = Math.floor(MAGICINTS[smallidx] / 2);
  let sizesmall = [MAGICINTS[smallidx], MAGICINTS[smallidx], MAGICINTS[smallidx]];
  const nbytes = dv.getInt32(pos); pos += 4;
  const bits = new Bits(u8, pos);
  const inv = 1 / precision;
  const thiscoord = [0, 0, 0], prevcoord = [0, 0, 0];
  let i = 0, o = 0, run = 0;
  const put = c => { coords[o++] = c[0] * inv * 10; coords[o++] = c[1] * inv * 10; coords[o++] = c[2] * inv * 10; };
  while (i < natoms) {
    if (bitsize === 0) {
      for (let k = 0; k < 3; k++) thiscoord[k] = bits.get(bitsizeint[k]);
    } else {
      bits.ints(bitsize, sizeint, thiscoord);
    }
    i++;
    for (let k = 0; k < 3; k++) { thiscoord[k] += minint[k]; prevcoord[k] = thiscoord[k]; }
    const flag = bits.get(1);
    let isSmaller = 0;
    if (flag === 1) {
      run = bits.get(5);
      isSmaller = run % 3;
      run -= isSmaller;
      isSmaller--;
    }
    if (run > 0) {
      for (let k = 0; k < run; k += 3) {
        bits.ints(smallidx, sizesmall, thiscoord);
        i++;
        for (let m = 0; m < 3; m++) thiscoord[m] += prevcoord[m] - smallnum;
        if (k === 0) {
          // the compressor swapped the first two atoms (better for water), so swap back
          for (let m = 0; m < 3; m++) { const t = thiscoord[m]; thiscoord[m] = prevcoord[m]; prevcoord[m] = t; }
          put(prevcoord);
        } else {
          for (let m = 0; m < 3; m++) prevcoord[m] = thiscoord[m];
        }
        put(thiscoord);
      }
    } else {
      put(thiscoord);
    }
    smallidx += isSmaller;
    if (isSmaller < 0) {
      smallnum = smaller;
      smaller = smallidx > FIRSTIDX ? Math.floor(MAGICINTS[smallidx - 1] / 2) : 0;
    } else if (isSmaller > 0) {
      smaller = smallnum;
      smallnum = Math.floor(MAGICINTS[smallidx] / 2);
    }
    sizesmall = [MAGICINTS[smallidx], MAGICINTS[smallidx], MAGICINTS[smallidx]];
  }
  return pos + Math.ceil(nbytes / 4) * 4;
}

export function readXTC(buffer, { first = 0, last = -1, stride = 1 } = {}) {
  const u8 = new Uint8Array(buffer);
  const dv = new DataView(buffer instanceof ArrayBuffer ? buffer : u8.buffer, u8.byteOffset, u8.byteLength);
  const frames = [];
  let pos = 0, n = 0;
  while (pos + 4 <= u8.length) {
    const magic = dv.getInt32(pos);
    if (magic !== 1995) throw new Error(`Not an .xtc file (frame ${n} starts with ${magic}, not 1995).`);
    const natoms = dv.getInt32(pos + 4);
    const step = dv.getInt32(pos + 8);
    const time = dv.getFloat32(pos + 12);
    pos += 16;
    const box = [];
    for (let k = 0; k < 9; k++) box.push(dv.getFloat32(pos + 4 * k) * 10);
    pos += 36 + 4; // box, then natoms again
    const coords = new Float32Array(natoms * 3);
    if (natoms <= 9) {
      for (let k = 0; k < natoms * 3; k++) coords[k] = dv.getFloat32(pos + 4 * k) * 10;
      pos += natoms * 12;
    } else {
      pos = decompress(dv, u8, pos, natoms, coords);
    }
    const keep = n >= first && (last < 0 || n <= last) && (n - first) % stride === 0;
    if (keep) frames.push({ step, time, box, coords });
    n++;
  }
  return frames;
}
