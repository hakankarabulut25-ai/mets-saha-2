// METS Saha 2 — dışa verilen JPEG'e çekim zamanı ve konum (EXIF) yazar. Görüntü verisi değişmez.
const enc = s => [...s].map(c => c.charCodeAt(0) & 255);
export function stampJpeg(jpg, { at, gps, text }) {
  if (jpg[0] !== 0xFF || jpg[1] !== 0xD8) return jpg;
  const d = new Date(at || "");
  const p2 = n => String(n).padStart(2, "0"), u16 = n => [n >> 8 & 255, n & 255], u32 = n => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255];
  const ascii = s => [2, s.length + 1, [...enc(s), 0]], rat = (...v) => [5, v.length, v.flatMap(([a, b]) => [...u32(a), ...u32(b)])];
  const ifd = (entries, start) => { // entries: [etiket, tür, sayı, bayt]
    let off = start + 2 + entries.length * 12 + 4; const head = [...u16(entries.length)], tail = [];
    for (const [tag, type, n, b] of entries.sort((a, c) => a[0] - c[0])) { head.push(...u16(tag), ...u16(type), ...u32(n)); if (b.length <= 4) head.push(...b, ...Array(4 - b.length).fill(0)); else { head.push(...u32(off)); const q = b.length % 2 ? [...b, 0] : b; tail.push(...q); off += q.length; } }
    return [...head, 0, 0, 0, 0, ...tail];
  };
  const time = isNaN(d) ? null : `${d.getFullYear()}:${p2(d.getMonth() + 1)}:${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  const dms = v => { v = Math.abs(v); const a = Math.floor(v), m = Math.floor((v - a) * 60), s = Math.round(((v - a) * 60 - m) * 60 * 1e4); return rat([a, 1], [m, 1], [s, 1e4]); };
  const exif = time ? [[0x9003, ...ascii(time)]] : [], g = gps ? [[0, 1, 4, [2, 3, 0, 0]], [1, ...ascii(gps.lat < 0 ? "S" : "N")], [2, ...dms(gps.lat)], [3, ...ascii(gps.lon < 0 ? "W" : "E")], [4, ...dms(gps.lon)], [0x1F, ...rat([Math.round((gps.accuracy || 0) * 10), 10])]] : [];
  const tr = String(text || "").replace(/[çğıöşüÇĞİÖŞÜ]/g, c => ({ ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", Ç: "C", Ğ: "G", İ: "I", Ö: "O", Ş: "S", Ü: "U" })[c]).replace(/[^\x20-\x7e]/g, "");
  const base = () => [[0x112, 3, 1, u16(1)], [0x131, ...ascii("METS Saha 2")], ...(tr ? [[0x10E, ...ascii(tr)]] : [])];
  const build = (e, q) => ifd([...base(), ...(exif.length ? [[0x8769, 4, 1, u32(e)]] : []), ...(g.length ? [[0x8825, 4, 1, u32(q)]] : [])], 8);
  const n0 = build(0, 0).length, e0 = 8 + n0, eb = exif.length ? ifd(exif, e0) : [], g0 = e0 + eb.length, gb = g.length ? ifd(g, g0) : [];
  const tiff = [0x4D, 0x4D, 0, 42, ...u32(8), ...build(e0, g0), ...eb, ...gb], seg = [...enc("Exif"), 0, 0, ...tiff];
  let i = 2; if (jpg[2] === 0xFF && jpg[3] === 0xE0) i = 4 + (jpg[4] << 8 | jpg[5]); // JFIF başlığı yerine EXIF
  const r = new Uint8Array(2 + 4 + seg.length + jpg.length - i);
  r.set([0xFF, 0xD8, 0xFF, 0xE1, ...u16(seg.length + 2), ...seg]); r.set(jpg.subarray(i), 6 + seg.length); return r;
}
