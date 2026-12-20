// METS Saha 2 — büyük ZIP dosyasını belleğe almadan okur: yalnız dizini ve istenen parçayı açar.
import { inflateSync } from "./fflate.js";
const view = async (f, a, b) => new DataView(await f.slice(a, b).arrayBuffer());
export async function openZip(file) {
  const n = file.size, from = Math.max(0, n - 65557), t = await view(file, from, n); let e = -1;
  for (let i = t.byteLength - 22; i >= 0; i--) if (t.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw Error("Dosya bozuk veya eksik inmiş.");
  const size = t.getUint32(e + 12, true), start = t.getUint32(e + 16, true), count = t.getUint16(e + 10, true);
  if (start + size > n) throw Error("Dosya bozuk veya eksik inmiş.");
  const d = await view(file, start, start + size), dec = new TextDecoder(), map = new Map();
  for (let p = 0; p + 46 <= d.byteLength && d.getUint32(p, true) === 0x02014b50;) {
    const ln = d.getUint16(p + 28, true), lx = d.getUint16(p + 30, true), lc = d.getUint16(p + 32, true);
    map.set(dec.decode(new Uint8Array(d.buffer, p + 46, ln)), { method: d.getUint16(p + 10, true), size: d.getUint32(p + 20, true), at: d.getUint32(p + 42, true) });
    p += 46 + ln + lx + lc;
  }
  if (map.size % 65536 !== count) throw Error("Dosya bozuk veya eksik inmiş.");
  return { names: () => [...map.keys()], has: k => map.has(k), async get(k) {
    const x = map.get(k); if (!x) return null;
    const h = await view(file, x.at, x.at + 30); if (h.getUint32(0, true) !== 0x04034b50) throw Error("Dosya bozuk.");
    const a = x.at + 30 + h.getUint16(26, true) + h.getUint16(28, true), u = new Uint8Array(await file.slice(a, a + x.size).arrayBuffer());
    return x.method === 0 ? u : inflateSync(u);
  } };
}
