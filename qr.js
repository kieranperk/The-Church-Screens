/* Minimal QR code generator, so the screen needs no outside service to draw codes.
   qrSvg(text) returns an <svg> element, or null if the text is too long (over 106 bytes).
   Byte mode, error correction level L, versions 1-5 (all single-block). */
(() => {
  const DATA = [0, 19, 34, 55, 80, 108], ECC = [0, 7, 10, 15, 20, 26];   // codewords per version

  // GF(256) tables for Reed-Solomon
  const EXP = [], LOG = [];
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  const mul = (a, b) => a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0;

  function eccFor(data, n) {
    let gen = [1];
    for (let i = 0; i < n; i++) {
      const next = new Array(gen.length + 1).fill(0);
      gen.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= mul(c, EXP[i]); });
      gen = next;
    }
    const rem = data.concat(new Array(n).fill(0));
    for (let i = 0; i < data.length; i++) {
      const f = rem[i];
      gen.forEach((c, j) => { rem[i + j] ^= mul(c, f); });
    }
    return rem.slice(data.length);
  }

  function codewords(bytes, v) {
    const bits = [];
    const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push(val >> i & 1); };
    put(4, 4); put(bytes.length, 8); bytes.forEach(b => put(b, 8));
    for (let i = 0; i < 4 && bits.length < DATA[v] * 8; i++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let pad = 0xec; data.length < DATA[v]; pad ^= 0xec ^ 0x11) data.push(pad);
    return data.concat(eccFor(data, ECC[v]));
  }

  const MASKS = [
    (r, c) => (r + c) % 2 === 0, r => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
    (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2 === 0, (r, c) => r * c % 2 + r * c % 3 === 0,
    (r, c) => (r * c % 2 + r * c % 3) % 2 === 0, (r, c) => ((r + c) % 2 + r * c % 3) % 2 === 0
  ];

  function matrix(words, v, mask) {
    const n = 17 + 4 * v;
    const m = Array.from({ length: n }, () => new Array(n).fill(null));
    const set = (r, c, on) => { if (r >= 0 && c >= 0 && r < n && c < n) m[r][c] = on ? 1 : 0; };
    for (const [y, x] of [[3, 3], [3, n - 4], [n - 4, 3]])                 // finder patterns
      for (let r = -4; r <= 4; r++) for (let c = -4; c <= 4; c++) {
        const d = Math.max(Math.abs(r), Math.abs(c)); set(y + r, x + c, d !== 2 && d !== 4);
      }
    if (v > 1) for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) // alignment pattern
      set(n - 7 + r, n - 7 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
    for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }   // timing

    const fmt = 1 << 3 | mask;                                            // format info (01 = level L)
    let rem = fmt;
    for (let i = 0; i < 10; i++) rem = rem << 1 ^ (rem >> 9) * 0x537;
    const f = (fmt << 10 | rem) ^ 0x5412, bit = i => f >> i & 1;
    for (let i = 0; i < 6; i++) set(i, 8, bit(i));
    set(7, 8, bit(6)); set(8, 8, bit(7)); set(8, 7, bit(8));
    for (let i = 9; i < 15; i++) set(8, 14 - i, bit(i));
    for (let i = 0; i < 8; i++) set(8, n - 1 - i, bit(i));
    for (let i = 8; i < 15; i++) set(n - 15 + i, 8, bit(i));
    set(n - 8, 8, 1);

    let k = 0;                                                            // data, zig-zag from bottom right
    for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
      if (right === 6) right--;
      for (let i = 0; i < n; i++) for (const c of [right, right - 1]) {
        const r = up ? n - 1 - i : i;
        if (m[r][c] !== null) continue;
        const b = k < words.length * 8 ? words[k >> 3] >> 7 - (k & 7) & 1 : 0;
        m[r][c] = b ^ (MASKS[mask](r, c) ? 1 : 0); k++;
      }
    }
    return m;
  }

  function penalty(m) {
    const n = m.length; let p = 0, dark = 0;
    const lines = m.map(r => r.join('')).concat(m.map((_, c) => m.map(r => r[c]).join('')));
    for (const l of lines) {
      for (const run of l.match(/0{5,}|1{5,}/g) || []) p += run.length - 2;
      for (let i = 0; i + 11 <= n; i++) { const s = l.slice(i, i + 11); if (s === '10111010000' || s === '00001011101') p += 40; }
    }
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      dark += m[r][c];
      if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) p += 3;
    }
    return p + 10 * Math.floor(Math.abs(dark / (n * n) - 0.5) * 20);
  }

  window.qrSvg = text => {
    const bytes = [...new TextEncoder().encode(text)];
    const v = DATA.findIndex((d, i) => i && bytes.length <= d - 2);
    if (v < 1) return null;
    const words = codewords(bytes, v);
    const m = MASKS.map((_, i) => matrix(words, v, i)).sort((a, b) => penalty(a) - penalty(b))[0];
    const size = m.length + 8;                                            // includes the 4-module quiet zone
    let d = '';
    m.forEach((row, r) => row.forEach((on, c) => { if (on) d += `M${c + 4} ${r + 4}h1v1h-1z`; }));
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    path.setAttribute('d', d);
    svg.appendChild(path);
    return svg;
  };
})();
