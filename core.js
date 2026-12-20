// METS Saha 2 — çekirdek: biçimler, alan/mesafe hesabı, KML, doğrulama, METS dosya biçimi.
// Bu dosya ekrana dokunmaz; bütün hesaplar burada durur.

export const VERSION = "2.4.2";
export const MAX_PHOTOS = 12;
export const RESULTS = ["Boş-kullanılmıyor", "İşgalli", "Kısmen işgalli", "Kamu kullanımında", "Sınır ihtilafı", "Yerinde tespit edilemedi"];
export const OCCUPIED = ["İşgalli", "Kısmen işgalli"];
export const USES = ["Tarım", "Konut", "Ticaret", "Depo", "Bahçe", "Hayvancılık", "Otopark", "Yol/Geçiş", "Diğer"];
export const SIGN_STATES = ["İmzalandı", "İmzadan imtina etti", "Kullanıcı bulunamadı", "İmza alınmadı / gerekli değil"];
export const REVISIT_REASONS = ["Kullanıcı bulunamadı", "Sınır belirsiz", "Fotoğraf / delil eksik", "KML kontrol gerekli", "Ulaşım / hava engeli", "Kurum / belge teyidi gerekli", "Diğer"];
export const NOTE_TAGS = ["Araç girmez", "Muhtarla git", "Çit / kapı var", "Dere / geçiş engeli", "Telefon çekmiyor", "Giriş noktası önemli"];
export const OFFICE_TASKS = ["TCKN araştır", "KML kontrol", "İzin araştır", "Dosya incele", "Hukuki değerlendirme", "İmar / kurum araştırması"];
export const PHOTO_TYPES = ["Genel görünüm", "İşgal alanı", "Yapı", "Sınır", "Giriş", "Diğer"];
export const BASES = ["Şagilin beyanı", "Muhtar / komşu beyanı", "Önceki tespit", "Belge", "Uydu / hava fotoğrafı", "Tahmin"];
export const CLAIMS = { "Dedemden kaldı": "Hukuki değerlendirme", "Satın aldım": "Dosya incele", "Kiracıyım": "İzin araştır", "İzin aldım": "İzin araştır" };
export const DATE_SOURCES = ["Uydu görüntüsü", "Hava fotoğrafı", "Belge", "Muhtar / komşu beyanı", "Şagilin beyanı", "Diğer"];
export const BUILDINGS = ["Yapı yok", "Kullanana ait", "Başkasına ait", "Hazineye ait", "Bilinmiyor"];
export const YNU = ["Evet", "Hayır", "Bilinmiyor"];
export const GPS_FRESH_MS = 60000, GPS_COARSE = 50;

/* ---------- metin ve sayı ---------- */
export const val1 = v => Array.isArray(v) ? (v[0] || "") : (v ?? "");
export const str = v => String(val1(v) ?? "").trim();
export const upper = v => String(v ?? "").trim().toLocaleUpperCase("tr-TR");
export const clone = x => JSON.parse(JSON.stringify(x ?? null));

/** Türkçe sayı okur: 9.440,00 · 9440 · 9.440 · 1.009.440 · 9440.5 */
export function parseNumber(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let x = String(v ?? "").replace(/\s|m²|m2/gi, "");
  if (!x) return null;
  if (x.includes(",")) {
    if (x.lastIndexOf(",") > x.lastIndexOf(".")) x = x.replace(/\./g, "").replace(",", ".");
    else x = x.replace(/,/g, "");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(x)) x = x.replace(/\./g, "");
  return /^-?\d+(\.\d+)?$/.test(x) ? Number(x) : null;
}
export const fmtArea = n => Number.isFinite(n) ? n.toLocaleString("tr-TR", { maximumFractionDigits: n < 100 ? 2 : 0 }) : "—";
export const fmtDist = d => !Number.isFinite(d) ? "" : d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toLocaleString("tr-TR", { maximumFractionDigits: d < 10000 ? 1 : 0 })} km`;
export const fmtDate = (iso, time = true) => {
  const d = new Date(iso || "");
  if (isNaN(d)) return "";
  return d.toLocaleString("tr-TR", time ? { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" } : { day: "2-digit", month: "2-digit", year: "numeric" });
};
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function validTckn(v) {
  if (!/^[1-9]\d{10}$/.test(v)) return false;
  const d = [...v].map(Number), odd = d[0] + d[2] + d[4] + d[6] + d[8], even = d[1] + d[3] + d[5] + d[7];
  return (((odd * 7 - even) % 10) + 10) % 10 === d[9] && d.slice(0, 10).reduce((a, b) => a + b, 0) % 10 === d[10];
}
/** T.C. / VKN numarasını son 4 hanesi görünür şekilde maskeler. */
export function maskId(v) {
  const s = String(v ?? "").replace(/\s/g, "");
  if (s.length <= 4) return s;
  return "*".repeat(s.length - 4) + s.slice(-4);
}
/** Hazine payını doğrular: "Tam", "1/1", "1/2", "300/1200". Sayı gelirse (Excel tarih çevirisi olabilir) tahmin etmez. */
export function parseShare(v) {
  if (v === "" || v == null) return { ok: true, empty: true, text: "", num: null, den: null, warn: "" };
  if (typeof v === "number") return { ok: false, empty: false, text: String(v), num: null, den: null, warn: "Sayı olarak geldi (Excel '1/2' değerini tarihe çevirmiş olabilir); elle kontrol edin" };
  const s = String(v).trim();
  if (!s) return { ok: true, empty: true, text: "", num: null, den: null, warn: "" };
  if (/^tam$/i.test(s)) return { ok: true, empty: false, text: "Tam", num: 1, den: 1, warn: "" };
  const m = s.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (m) {
    const pay = Number(m[1]), payda = Number(m[2]);
    if (pay > 0 && payda > 0 && pay <= payda) return { ok: true, empty: false, text: `${pay}/${payda}`, num: pay, den: payda, warn: "" };
    return { ok: false, empty: false, text: s, num: pay, den: payda, warn: "Hazine payında 0 < pay ≤ payda olmalıdır" };
  }
  if (/^\d{4,6}$/.test(s)) return { ok: false, empty: false, text: s, num: null, den: null, warn: "Excel tarih seri sayısına benziyor; elle kontrol edin" };
  return { ok: false, empty: false, text: s, num: null, den: null, warn: "Hazine payı biçimi tanınmadı (ör. Tam, 1/2, 300/1200)" };
}
export const shareOf = (p, r) => str(r?.saha?.hazinePayi) || str(p?.hazinePayi);

/* ---------- sözleşmeler ---------- */
const cnorm = v => upper(v).replace(/\s+/g, " ").trim();
export const contractKey = c => [c?.no, c?.type, c?.holder, c?.start, c?.end].map(cnorm).join("|");
export function contractState(c, today = dayKey()) {
  const end = str(c?.end);
  if (!end) return "nobit";
  return end < today ? "expired" : "active";
}
export const hasActiveContract = (p, today = dayKey()) => Array.isArray(p?.contracts) && p.contracts.some(c => contractState(c, today) !== "expired");
export function mergeContracts(existing = [], incoming = [], mode = "add") {
  const out = mode === "replace" ? [] : (Array.isArray(existing) ? existing.map(c => ({ ...c })) : []);
  const seen = new Set(out.map(contractKey));
  for (const c of (Array.isArray(incoming) ? incoming : [])) {
    const k = contractKey(c);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ type: str(c.type), holder: str(c.holder), start: str(c.start), end: str(c.end), no: str(c.no), src: str(c.src), at: str(c.at) || new Date().toISOString() });
  }
  return out;
}
export function matchContract(row, props) {
  const tn = str(row.tasinmazNo);
  const ilce = placeName(row.ilce), mah = placeName(row.mahalle), ada = str(row.ada), parsel = str(row.parsel);
  if (tn) {
    const hit = props.filter(p => [p.zeminId, p.tasinmazNo].some(v => v && str(v) === tn));
    if (hit.length === 1) return { status: "matched", p: hit[0], method: "tasinmazNo" };
    if (hit.length > 1) return { status: "ambiguous", items: hit, method: "tasinmazNo" };
    // taşınmaz no ile eşleşmedi; konumla çelişiyor mu kontrol et
    if (mah && ada && parsel) {
      const loc = props.filter(p => same(p.parsel, parsel) && same(p.ada, ada) && (!ilce || placeName(p.ilce) === ilce) && placeName(p.mahalle) === mah);
      if (loc.length && loc.some(p => { const ptn = [p.zeminId, p.tasinmazNo].filter(Boolean).map(str); return ptn.length && !ptn.includes(tn); })) {
        return { status: "conflict", items: loc, reason: "taşınmaz no çelişiyor" };
      }
      if (loc.length === 1) return { status: "matched", p: loc[0], method: "ilce-mahalle-ada-parsel" };
      if (loc.length > 1) return { status: "ambiguous", items: loc, method: "ilce-mahalle-ada-parsel" };
    }
    return { status: "missing", items: [] };
  }
  if (!mah || !ada || !parsel) return { status: "incomplete", items: [], reason: "eksik bilgi" };
  const hit = props.filter(p => same(p.parsel, parsel) && same(p.ada, ada) && (!ilce || placeName(p.ilce) === ilce) && placeName(p.mahalle) === mah);
  if (hit.length === 1) return { status: "matched", p: hit[0], method: "ilce-mahalle-ada-parsel" };
  return { status: hit.length ? "ambiguous" : "missing", items: hit };
}

export function validVkn(v) {
  if (!/^\d{10}$/.test(v)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const t = (Number(v[i]) + 9 - i) % 10;
    let r = (t * 2 ** (9 - i)) % 9;
    if (t !== 0 && r === 0) r = 9;
    sum += r;
  }
  return (10 - (sum % 10)) % 10 === Number(v[9]);
}

/* ---------- geometri: noktalar [boylam, enlem] ---------- */
const RAD = Math.PI / 180, A = 6378137, E2 = 0.00669437999014;
function scaleAt(lat) { // WGS84 elipsoidinde bir radyanın metre karşılığı
  const s = Math.sin(lat * RAD), w = Math.sqrt(1 - E2 * s * s);
  return { y: A * (1 - E2) / w ** 3 * RAD, x: A / w * Math.cos(lat * RAD) * RAD };
}
export function geometry(p) {
  const g = (Array.isArray(p?.geometry) ? p.geometry : []).filter(q => Array.isArray(q) && Number.isFinite(Number(q[0])) && Number.isFinite(Number(q[1]))).map(q => [Number(q[0]), Number(q[1])]);
  return g.length >= 3 ? g : [];
}
function local(points) {
  const lat = points.reduce((a, p) => a + p[1], 0) / points.length, k = scaleAt(lat), o = points[0];
  return points.map(p => [(p[0] - o[0]) * k.x, (p[1] - o[1]) * k.y]);
}
function ringArea(points) {
  if (!points || points.length < 3) return 0;
  const q = local(points); let s = 0;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) s += q[j][0] * q[i][1] - q[i][0] * q[j][1];
  return Math.abs(s) / 2;
}
export function polygonArea(points, holes = []) {
  const outer = ringArea(points);
  if (!outer || !Array.isArray(holes) || !holes.length) return outer;
  return Math.max(0, outer - holes.reduce((a, h) => a + ringArea(h), 0));
}
export function parcelHoles(p) {
  const src = Array.isArray(p?.holes) ? p.holes : (Array.isArray(p?.kml?.holeCoords) ? p.kml.holeCoords : []);
  return src.filter(h => Array.isArray(h) && h.length >= 3).map(h => h.map(q => [Number(q[0]), Number(q[1])]));
}
export function centroid(points) {
  if (!points.length) return null;
  const q = local(points); let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) { const f = q[j][0] * q[i][1] - q[i][0] * q[j][1]; a += f; cx += (q[j][0] + q[i][0]) * f; cy += (q[j][1] + q[i][1]) * f; }
  if (Math.abs(a) < 1e-9) return points[0];
  const k = scaleAt(points.reduce((s, p) => s + p[1], 0) / points.length);
  return [points[0][0] + cx / (3 * a) / k.x, points[0][1] + cy / (3 * a) / k.y];
}
function inRing(pt, points) {
  let r = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) r = !r;
  }
  return r;
}
export function inside(pt, points, holes = []) {
  if (!inRing(pt, points)) return false;
  for (const h of holes) if (Array.isArray(h) && h.length >= 3 && inRing(pt, h)) return false;
  return true;
}
export function distance(a, b) {
  const k = scaleAt((a[1] + b[1]) / 2);
  return Math.hypot((b[0] - a[0]) * k.x, (b[1] - a[1]) * k.y);
}
function nearestOnEdge(pt, a, b) {
  const k = scaleAt(pt[1]), ax = (a[0] - pt[0]) * k.x, ay = (a[1] - pt[1]) * k.y, dx = (b[0] - a[0]) * k.x, dy = (b[1] - a[1]) * k.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
  return { d: Math.hypot(ax + t * dx, ay + t * dy), p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
}
/** Parsel sınırına uzaklık (m). İçerideyse 0. */
export function distanceToParcel(pt, points, holes = []) {
  if (!points.length) return Infinity;
  if (inside(pt, points, holes)) return 0;
  let best = nearestBorder(pt, points).d;
  for (const h of holes) if (Array.isArray(h) && h.length >= 3) {
    const d = nearestBorder(pt, h).d;
    if (d < best) best = d;
  }
  return best;
}
export function nearestBorder(pt, points) {
  let best = { d: Infinity, p: points[0] };
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) { const n = nearestOnEdge(pt, points[j], points[i]); if (n.d < best.d) best = n; }
  return best;
}
const turn = (a, b, c) => { const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); return Math.abs(v) < 1e-14 ? 0 : Math.sign(v); };
function crosses(a, b, c, d) { return turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0; }
export function selfCrosses(pts) {
  for (let i = 0; i < pts.length; i++) for (let j = i + 2; j < pts.length; j++) {
    if (i === 0 && j === pts.length - 1) continue;
    if (crosses(pts[i], pts[(i + 1) % pts.length], pts[j], pts[(j + 1) % pts.length])) return true;
  }
  return false;
}
/** İşgal çizimini parselle birlikte denetler. 1 m'ye kadar taşma dokunma payı sayılır. */
function intersectPt(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-18) return null;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
  return (t >= 0 && t <= 1 && u >= 0 && u <= 1) ? t : null;
}
export function checkDrawing(pts, parcel, holes = []) {
  const area = polygonArea(pts), total = polygonArea(parcel, holes), percent = total ? area / total * 100 : null;
  let problem = "";
  if (pts.length < 3) problem = "En az 3 köşe gerekli.";
  else if (selfCrosses(pts)) problem = "Çizgiler birbirini kesiyor.";
  else if (parcel.length) {
    const validHoles = (Array.isArray(holes) ? holes : []).filter(h => Array.isArray(h) && h.length >= 3);
    const outOuter = p => !inRing(p, parcel) && nearestBorder(p, parcel).d > 1;
    const inHole = p => validHoles.some(h => inRing(p, h) && nearestBorder(p, h).d > 1);
    const rings = [parcel, ...validHoles];
    for (let i = 0; i < pts.length && !problem; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ts = [0, 0.25, 0.5, 0.75, 1];
      for (const ring of rings) {
        for (let j = 0; j < ring.length; j++) {
          const c = ring[j], d = ring[(j + 1) % ring.length];
          if (crosses(a, b, c, d)) {
            const t = intersectPt(a, b, c, d);
            if (t != null) ts.push(t);
          }
        }
      }
      ts.sort((x, y) => x - y);
      for (let k = 0; k < ts.length && !problem; k++) {
        const p1 = [a[0] + (b[0] - a[0]) * ts[k], a[1] + (b[1] - a[1]) * ts[k]];
        if (outOuter(p1)) problem = "Çizim parsel sınırını aşıyor.";
        else if (inHole(p1)) problem = "Çizim parsel içindeki boşluğa giriyor.";
        if (!problem && k + 1 < ts.length) {
          const tm = (ts[k] + ts[k + 1]) / 2;
          const pm = [a[0] + (b[0] - a[0]) * tm, a[1] + (b[1] - a[1]) * tm];
          if (outOuter(pm)) problem = "Çizim parsel sınırını aşıyor.";
          else if (inHole(pm)) problem = "Çizim parsel içindeki boşluğa giriyor.";
        }
      }
    }
    if (!problem) {
      for (const h of validHoles) {
        const c = centroid(h);
        if ((c && inRing(c, pts)) || h.some(v => inRing(v, pts) && nearestBorder(v, pts).d > 1)) {
          problem = "Çizim parsel içindeki boşluğu kapsıyor.";
          break;
        }
      }
    }
  }
  return { area, percent, total, problem };
}

/* ---------- KML ---------- */
const key = v => upper(v).replace(/[^A-ZÇĞİÖŞÜ0-9]/g, "");
/** "Örnek Mahallesi", "ÖRNEK MAH.", "Örnek Köyü" → "ÖRNEK" */
export function placeName(v) {
  const words = upper(v).replace(/[^A-ZÇĞİÖŞÜÂÎÛ0-9]+/g, " ").trim().split(" ");
  const tail = ["MAHALLESİ", "MAHALLESI", "MAHALLE", "MAH", "M", "MH", "KÖYÜ", "KÖY", "İLÇESİ"];
  while (words.length > 1 && tail.includes(words[words.length - 1])) words.pop();
  return words.join("");
}
export function readKml(text, fileName = "") {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw Error(`${fileName}: KML okunamadı.`);
  const rows = [];
  for (const pm of doc.getElementsByTagName("Placemark")) {
    const parseRing = el => {
      let pts = (el?.textContent || "").trim().split(/\s+/).map(s => s.split(",").slice(0, 2).map(Number)).filter(a => a.length === 2 && a.every(Number.isFinite));
      if (pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts = pts.slice(0, -1);
      return pts;
    };
    const rings = [...pm.getElementsByTagName("Polygon")].map(poly => {
      const outer = poly.getElementsByTagName("outerBoundaryIs")[0] || poly;
      const pts = parseRing(outer.getElementsByTagName("coordinates")[0]);
      const holeCoords = [];
      for (const inner of poly.getElementsByTagName("innerBoundaryIs")) {
        const lrs = inner.getElementsByTagName("LinearRing");
        const coordsEls = lrs.length ? [...lrs].map(lr => lr.getElementsByTagName("coordinates")[0]) : [...inner.getElementsByTagName("coordinates")];
        for (const ce of coordsEls) { const hp = parseRing(ce); if (hp.length >= 3) holeCoords.push(hp); }
      }
      return { pts, holes: holeCoords.length, holeCoords };
    }).filter(r => r.pts.length >= 3).sort((a, b) => polygonArea(b.pts, b.holeCoords) - polygonArea(a.pts, a.holeCoords));
    if (!rings.length) continue;
    const data = new Map();
    for (const d of pm.getElementsByTagName("Data")) data.set(key(d.getAttribute("name")), (d.getElementsByTagName("value")[0]?.textContent || "").trim());
    for (const d of pm.getElementsByTagName("SimpleData")) data.set(key(d.getAttribute("name")), (d.textContent || "").trim());
    const get = (...n) => { for (const x of n) { const v = data.get(key(x)); if (v) return v; } return ""; };
    const name = (pm.getElementsByTagName("name")[0]?.textContent || "").trim(), m = name.match(/(\d+)\s*[-/ ]?\s*ada\s*[-/ ]?\s*(\d+)/i);
    rows.push({
      geometry: rings[0].pts, holeCoords: rings[0].holeCoords, allRings: rings.map(r => ({ pts: r.pts, holeCoords: r.holeCoords })), parts: rings.length, holes: rings.reduce((a, r) => a + r.holes, 0), fileName, name,
      takbisno: get("takbisno", "zeminid", "zemin no", "taşınmaz no", "tasinmazno"), il: get("idari_il_ad", "il"),
      ilce: get("idari_ilce_ad", "ilçe", "ilce"), mahalle: get("idari_mahalle_ad", "mahalle", "mahallesi"),
      ada: get("tapu_bilgileri_ada_no", "ada", "ada no") || m?.[1] || "", parsel: get("tapu_bilgileri_parsel_no", "parsel", "parselno", "parsel no") || m?.[2] || "",
      yuzolcumu: get("yuzolcumu", "yüzölçümü", "alan"), cinsi: get("tapucinsaciklama", "cinsi", "nitelik", "vasfi")
    });
  }
  return rows;
}
const same = (a, b) => String(a ?? "").trim().replace(/^0+(?=\d)/, "") === String(b ?? "").trim().replace(/^0+(?=\d)/, "");
/** KML satırına uyan taşınmazları bulur. sure=false: kimlik bilgisi eksik, gözle kontrol gerekir. */
export function matchKml(row, props) {
  if (row.takbisno) {
    const x = props.filter(p => [p.zeminId, p.tasinmazNo].some(v => v && String(v).trim() === row.takbisno));
    if (x.length) return { items: x, sure: true, method: "takbisno" };
  }
  if (!row.parsel) return { items: [], sure: false, method: "" };
  const i = placeName(row.ilce), m = placeName(row.mahalle);
  const x = props.filter(p => same(p.parsel, row.parsel) && (row.ada ? same(p.ada, row.ada) : true) && (!i || placeName(p.ilce) === i) && (!m || placeName(p.mahalle) === m));
  return { items: x, sure: !!(row.ada && m && i), method: "ilce-mahalle-ada-parsel" };
}
export function applyKml(row, p, sure, method, others) {
  const holeCoords = Array.isArray(row.holeCoords) ? row.holeCoords : [];
  const why = [], area = polygonArea(row.geometry, holeCoords), tak = parseNumber(p.yuzolcumu), diff = tak ? Math.abs(area - tak) / tak * 100 : null;
  if (diff != null && diff > 10) why.push(`tapu alanından %${diff.toFixed(0)} farklı`);
  if (!sure) why.push("KML'de ilçe/mahalle/ada bilgisi eksik");
  if (row.parts > 1) why.push(`${row.parts} parçalı, en büyüğü alındı`);
  if (holeCoords.length) why.push(`${holeCoords.length} iç boşluk alandan düşüldü`);
  if (!str(p.cinsi) && str(row.cinsi)) p.cinsi = str(row.cinsi);
  const c = centroid(row.geometry), ref = others.filter(o => o !== p && geometry(o).length && placeName(o.ilce) === placeName(p.ilce)).map(o => distance(c, centroid(geometry(o)))).sort((a, b) => a - b);
  if (c[0] < 25 || c[0] > 46 || c[1] < 35 || c[1] > 43) why.push("konum Türkiye dışında");
  else if (ref.length && ref[0] > 80000) why.push("aynı ilçedeki diğer parsellere çok uzak");
  p.geometry = row.geometry;
  if (holeCoords.length) p.holes = holeCoords; else delete p.holes;
  p.kml = { ...(p.kml || {}), status: why.length ? "review" : "matched", message: why.length ? `Kontrol edin: ${why.join(" · ")}` : "KML eşleşti", candidateCount: 1, invalidCount: 0, matchMethod: `mobile-${method}`, sourceFile: row.fileName, source: "TKGM/MEGSİS manuel KML", mobileAddedAt: new Date().toISOString(), areaDifferencePercent: diff == null ? null : Number(diff.toFixed(2)), takbisno: row.takbisno };
  return why;
}
export const kmlNeedsReview = p => geometry(p).length > 0 && !!p.kml?.status && !["MATCHED", "ESLESTI", "EŞLEŞTİ"].includes(String(p.kml.status).toLocaleUpperCase("en-US"));

/* ---------- kayıtlar ---------- */
export const newRecord = p => ({ propertyId: p.id, key: p.key ?? p.id, status: "draft", report: clone(p.report) || {}, saha: {}, signature: "", rounds: [], history: (Array.isArray(p.history) ? p.history : []).map(normHistory).filter(Boolean) });
export function normHistory(h) {
  if (!h || typeof h !== "object") return null;
  return { id: h.id || `H-${Date.parse(h.at || h.completedAt || h.date || "") || 0}-${Math.random().toString(36).slice(2, 6)}`, at: h.at || h.completedAt || h.date || "", source: h.source || "history", report: clone(h.report || h.tespit) || {}, occupationAreaM2: Number(h.occupationAreaM2 ?? h.saha?.occupationAreaM2) || null, occupationPercent: Number(h.occupationPercent ?? h.saha?.occupationPercent) || null, photos: Array.isArray(h.photos) ? h.photos.slice(0, 2) : [], photoCount: Number(h.photoCount ?? h.photos?.length) || 0 };
}
export const touched = r => !!(r && (r.saha?.updatedAt || r.saha?.gps || r.saha?.photoMeta?.length || r.signature));
export function stateOf(r) {
  if (r?.saha?.revisit?.required) return "revisit";
  if (r?.status === "completed") return "done";
  return touched(r) ? "draft" : "todo";
}
export const STATE_TEXT = { todo: "Yapılmadı", draft: "Taslak", done: "Tamamlandı", revisit: "Tekrar gidilecek" };
export const drawing = r => (Array.isArray(r?.saha?.occupationGeometry) ? r.saha.occupationGeometry : []).map(q => [Number(q[0]), Number(q[1])]);
const OCC_FIELDS = ["kullanimAmaclari", "kullanimAlani", "baslangicTarihi", "kullaniciAdi", "kullaniciKimlik", "kullaniciAdres"];
export const occupantIn = rep => OCCUPIED.includes(str(rep?.tespitSonucu)) || OCC_FIELDS.some(k => str(rep?.[k]));
/** Parselde eski işgal/şagil bilgisi var mı? Varsa toplu "Boş" işlemine alınmaz. */
export function hasOccupant(p, r) {
  const last = (r?.history || []).at(-1);
  return occupantIn(r?.report ?? p.report) || drawing(r).length > 0 || occupantIn(last?.report) || occupantIn(r?.rounds?.at(-1)?.report) || (!r && occupantIn((p.history || []).at(-1)?.report));
}
const after = (a, r) => !!a && a >= (r.saha.updatedAt || "");
/** METS sonuç dosyasına girmemiş kayıt */
export const isUnsent = r => touched(r) && !after(r.saha.lastExportedAt, r);
/** Fotoğraflarıyla birlikte telefondan hiç çıkmamış kayıt (Excel listesi fotoğraf taşımadığı için sayılmaz) */
export const isUnexported = r => isUnsent(r) && !after(r.saha.zipAt, r);
export const signText = r => JSON.stringify([r.report, drawing(r)]);

export function snapshot(r, source = "METS Saha") {
  return { id: `H-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, at: r.saha?.completedAt || new Date().toISOString(), source, report: clone(r.report), occupationAreaM2: Number(r.saha?.occupationAreaM2) || null, occupationPercent: Number(r.saha?.occupationPercent) || null, photos: [], photoCount: r.saha?.photoMeta?.length || 0 };
}
const snapKey = s => JSON.stringify([s.report, s.occupationAreaM2, String(s.at).slice(0, 10)]); // tarih de anahtarda: "durum aynı" olan yıl da geçmişte kalır
export function pushHistory(r, snap) {
  if (r.history.some(h => snapKey(h) === snapKey(snap))) return false;
  r.history = [...r.history, snap].slice(-12);
  return true;
}
const DRAW_KEYS = ["occupationGeometry", "occupationAreaM2", "occupationPercent", "parcelKmlAreaM2", "occupationMeasuredAt", "occupationMethod", "occupationAreaSynced"];
export function clearDrawing(r) { for (const k of DRAW_KEYS) delete r.saha[k]; }
export function clearOccupant(r) { for (const k of OCC_FIELDS) r.report[k] = k === "kullanimAmaclari" ? [] : ""; clearDrawing(r); }

/** Tamamlama denetimi. errors: tamamlamayı engeller · warnings: onay ister. */
export function validate(p, r, photoCount, people = []) {
  const errors = [], warnings = [], rep = r.report, res = str(rep.tespitSonucu), occ = OCCUPIED.includes(res), g = r.saha.gps;
  const area = parseNumber(rep.kullanimAlani), total = parseNumber(p.yuzolcumu) || polygonArea(geometry(p), parcelHoles(p));
  if (!res) errors.push("Tespit sonucu seçilmedi");
  if (occ) {
    if (!str(rep.kullanimAmaclari)) errors.push("Kullanım amacı seçilmedi");
    if (!str(rep.kullaniciAdi)) errors.push("Kullanıcı / fuzuli şagil yazılmadı");
    if (res === "Kısmen işgalli" && !str(rep.kullanimAlani)) errors.push("Kullanım alanı yazılmadı");
    if (str(rep.kullanimAlani) && !(area > 0)) errors.push("Kullanım alanı sayı olarak okunamadı");
    if (area > 0 && total > 0 && area > total * 1.02) errors.push(`Kullanım alanı (${fmtArea(area)} m²) parselden (${fmtArea(total)} m²) büyük`);
    if (str(rep.baslangicTarihi) > dayKey()) errors.push("Başlangıç tarihi ileri bir tarih");
    const id = str(rep.kullaniciKimlik).replace(/\s/g, "");
    if (id && !validTckn(id) && !validVkn(id)) warnings.push("T.C./VKN doğrulanamadı, rakamları kontrol edin");
    const d = drawing(r);
    if (d.length) { const c = checkDrawing(d, geometry(p), parcelHoles(p)); if (c.problem) errors.push(`İşgal çizimi: ${c.problem}`); }
    else if (res === "Kısmen işgalli" && geometry(p).length) warnings.push("İşgal alanı haritada çizilmedi");
  }
  if (occ) {
    const drawn = Number(r.saha.occupationAreaM2) || 0, b = bracket(datingOf(r)), start = str(rep.baslangicTarihi);
    if (drawn && area > 0 && Math.abs(area - drawn) / drawn > .1) warnings.push(`Yazılan alan (${fmtArea(area)} m²) çizilenden (${fmtArea(drawn)} m²) farklı`);
    if (!start) warnings.push("Kullanım başlangıcı yazılmadı");
    else if (!r.saha.startBasis) warnings.push("Başlangıç tarihinin dayanağı seçilmedi");
    if (start && b && (start > b.to || (b.from && start < b.from))) warnings.push(`Başlangıç tarihi bulgularla uyuşmuyor: ${bracketText(b)}`);
    const q = r.saha.rights || {};
    if (!q.contract || !q.share || !q.building) warnings.push("Sözleşme, paydaşlık ve yapı soruları yanıtlanmadı");
    if (hasActiveContract(p)) warnings.push("Bu parselde süren sözleşme görünüyor; kontrol edin");
    if (q.share === "Evet" && !shareOf(p, r)) warnings.push("Taşınmazda pay var ama Hazine payı boş");
    const rawSh = r.saha.hazinePayi !== undefined && r.saha.hazinePayi !== "" ? r.saha.hazinePayi : p.hazinePayi;
    if (typeof rawSh === "number" || (rawSh && !parseShare(rawSh).ok)) warnings.push(`Hazine payı: ${parseShare(rawSh).warn}`);
    const kid = str(rep.kullaniciKimlik).replace(/\s/g, "");
    if (r.saha.idCheck) errors.push(`T.C. no önceki kişiye (${r.saha.idCheck}) ait olabilir`);
    if (kid && Array.isArray(people) && people.length) {
      const card = people.find(x => x.kimlik && str(x.kimlik) === kid);
      if (card && upper(card.name) !== upper(rep.kullaniciAdi)) warnings.push(`Bu numara başka bir adla kayıtlı: ${card.name}`);
    }
  }
  const again = (r.rounds || []).length > 0, why = str(rep.aciklama), need = t => again && !why ? errors.push(`${t} (alınamadıysa nedenini Açıklama'ya yazın)`) : warnings.push(t);
  if (!photoCount) need(again ? "Yeni döneme ait fotoğraf yok" : "Fotoğraf yok");
  if (!g) need(again ? "Yeni döneme ait konum yok" : "Konum kaydedilmedi");
  if (g && g.accuracy > GPS_COARSE) warnings.push(`Konum çok kaba (±${Math.round(g.accuracy)} m)`);
  if (g && geometry(p).length) { const d = distanceToParcel([g.lon, g.lat], geometry(p)); if (d > farLimit(g.accuracy)) warnings.push(`Kayıtlı konum parselden ${fmtDist(d)} uzakta`); }
  if (kmlNeedsReview(p)) warnings.push("Parsel sınırı (KML) kontrol bekliyor");
  if (str(rep.imzaDurumu) === "İmzalandı" && !r.signature) warnings.push("“İmzalandı” seçili ama imza yok");
  if (r.signature && r.saha.signedText && r.saha.signedText !== signText(r)) warnings.push("İmzadan sonra bilgiler değişti");
  return { errors, warnings };
}

/** Kaba konum denetimi gevşetmez: pay en çok 100 m. */
export const farLimit = acc => Math.max(50, Math.min(acc || 0, GPS_COARSE) * 2);

/* ---------- dönemler: her tespit kendi delilleriyle ayrı saklanır ---------- */
export const tespitDay = r => r?.saha?.completedAt ? dayKey(new Date(r.saha.completedAt)) : "";
export const addDays = (day, n) => { const [y, m, d] = day.split("-").map(Number); return dayKey(new Date(y, m - 1, d + n)); };
export const addYears = (day, n) => { const [y, m, d] = day.split("-").map(Number), t = new Date(y + n, m - 1, d); return dayKey(t.getMonth() === m - 1 ? t : new Date(y + n, m, 0)); };
export const dayText = d => /^\d{4}-\d{2}-\d{2}$/.test(d || "") ? d.split("-").reverse().join(".") : "";
export const daysLeft = day => Math.round((new Date(`${day}T12:00`) - new Date(`${dayKey()}T12:00`)) / 864e5);
/** Son tespitin üzerinden bir yıl geçti mi? (Yönetmelik 84/1: yılda en az bir) */
export const isDue = r => r?.status === "completed" && !!tespitDay(r) && addYears(tespitDay(r), 1) <= dayKey();
export function newRound(r) {
  const { rev, rounds = [], history, propertyId, key, ...old } = clone(r), s = old.saha, now = new Date().toISOString();
  const saha = { updatedAt: now, roundAt: now };
  for (const k of ["entryPoint", "fieldNote", "fieldNoteTags", "dating"]) if (s[k]) saha[k] = clone(s[k]);
  return { ...r, status: "draft", signature: "", report: { tespitSonucu: [], kullanimAmaclari: [], kullanimAlani: "", baslangicTarihi: "", kullaniciAdi: "", kullaniciKimlik: "", kullaniciAdres: "", aciklama: "", imzaDurumu: "" }, saha, rounds: [...rounds, { id: `D-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ...old }] };
}
/** "Durum aynı": bilgileri getirir; konum, fotoğraf, imza ve açıklama getirilmez. */
export function carryOver(r) {
  const o = r.rounds.at(-1); if (!o) return;
  for (const k of ["tespitSonucu", ...OCC_FIELDS]) if (o.report[k] != null) r.report[k] = clone(o.report[k]);
  for (const k of ["personId", "personDesc", "rights", "hazinePayi", "startBasis", "statement", "claims", "takdirBilgi", ...DRAW_KEYS]) if (o.saha[k] != null) r.saha[k] = clone(o.saha[k]);
  r.saha.carriedFrom = tespitDay(o);
}
/** Şimdikinden önceki tespit: {report, day, area} */
export function previous(r) {
  const o = r?.rounds?.at(-1);
  if (o) return { report: o.report, day: tespitDay(o), area: parseNumber(o.report.kullanimAlani) || Number(o.saha.occupationAreaM2) || null, round: o };
  const day = tespitDay(r), h = (r?.history || []).filter(x => x.at && (!day || dayKey(new Date(x.at)) < day) && str(x.report?.tespitSonucu)).at(-1);
  return h ? { report: h.report, day: dayKey(new Date(h.at)), area: parseNumber(h.report.kullanimAlani) || h.occupationAreaM2 } : null;
}
export function changes(r) {
  const o = previous(r); if (!o || !str(r.report.tespitSonucu)) return null;
  const a = parseNumber(r.report.kullanimAlani) || Number(r.saha.occupationAreaM2) || null, out = [], f = (t, x, y) => { if (x !== y) out.push(`${t}: ${x || "—"} → ${y || "—"}`); };
  f("Sonuç", str(o.report.tespitSonucu), str(r.report.tespitSonucu)); f("Kullanan", str(o.report.kullaniciAdi), str(r.report.kullaniciAdi)); f("Amaç", str(o.report.kullanimAmaclari), str(r.report.kullanimAmaclari));
  const pct = a && o.area ? (a - o.area) / o.area * 100 : null;
  if (pct != null && Math.abs(pct) >= 1) out.push(`Alan: ${fmtArea(o.area)} → ${fmtArea(a)} m² (${pct > 0 ? "+" : "−"}%${Math.abs(pct).toFixed(0)})`);
  return { day: o.day, list: out, pct };
}
/** Kayda bağlı bütün fotoğraflar (eski dönemler ve tarih bulguları dahil) */
export const photoIds = r => [...new Set([r, ...(r.rounds || [])].flatMap(x => [...(x.saha?.photoMeta || []).map(m => m.id), ...(x.saha?.dating || []).map(d => d.photoId)]).filter(Boolean))];

/* ---------- işgal ne zaman başladı? "o tarihte yok / var" bulguları ---------- */
export function datingOf(r) {
  const out = (r.saha.dating || []).map(d => ({ ...d })), days = new Set(), add = (day, rep, src) => { const res = str(rep?.tespitSonucu); if (!day || days.has(day)) return; if (OCCUPIED.includes(res)) { out.push({ date: day, state: "var", src }); days.add(day); } else if (res === "Boş-kullanılmıyor") { out.push({ date: day, state: "yok", src }); days.add(day); } };
  const now = tespitDay(r) || dayKey(); add(now, r.report, "Bu tespit");
  for (const o of r.rounds || []) add(tespitDay(o), o.report, "Önceki tespit");
  for (const h of r.history || []) if (h.at && dayKey(new Date(h.at)) < now && !/Silinmeden|öncesi/.test(h.source || "")) add(dayKey(new Date(h.at)), h.report, "Önceki tespit");
  return out.filter(d => d.date).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
}
export function bracket(list) {
  const s = list.filter(d => d.state !== "belirsiz"), no = s.filter(d => d.state === "yok"), from = no.at(-1)?.date || "", yes = s.filter(d => d.state === "var"), to = yes.find(d => d.date > from)?.date;
  if (!to) return null;
  return { from, to, earlier: from && yes[0].date <= from ? yes[0].date : "", findings: s.length };
}
export const bracketText = b => !b ? "" : `${b.from ? `${dayText(b.from)} tarihinde yok, ${dayText(b.to)} tarihinde var` : `en geç ${dayText(b.to)} tarihinde var; öncesine ait "yok" bulgusu yok`}${b.earlier ? `. ${dayText(b.earlier)} tarihinde de görülmüş: arada kesinti olabilir` : ""}`;
/** Ecrimisil için geriye gidilebilecek dönem: en çok 5 yıl (Yönetmelik 85/1) */
export function period(r) {
  const end = tespitDay(r), start = str(r.report.baslangicTarihi); if (!end || !start) return null;
  const limit = addYears(end, -5); return { start: start > limit ? start : limit, end, cut: start < limit };
}

/* ---------- süreler (Hazine Taşınmazlarının İdaresi Hk. Yön. 85/1, 86/1-2, 87/1) ---------- */
export function deadline(x) {
  if (x?.status !== "completed" || !OCCUPIED.includes(str(x.report?.tespitSonucu)) || !tespitDay(x)) return null;
  const t = x.saha.takip || {}; if (t.kapali) return null;
  if (!t.takdir) return { step: "Ecrimisil takdiri", due: addDays(tespitDay(x), 15), rule: "tespitten 15 gün" };
  if (!t.teblig) return { step: "İhbarnamenin tebliği", due: addDays(t.takdir, 15), rule: "takdirden 15 gün" };
  const f = addDays(t.teblig, 30), o = addDays(t.teblig, 60);
  return f >= dayKey() ? { step: "Düzeltme talebi süresi biter", due: f, rule: "tebliğden 30 gün", wait: true } : { step: "Ödeme süresi biter", due: o, rule: "tebliğden 60 gün", wait: true };
}

/* ---------- gerçekten fuzuli şagil mi? ---------- */
export function rightsIssues(r, p = null) {
  const q = r?.saha?.rights || {}, out = [];
  if (!OCCUPIED.includes(str(r?.report?.tespitSonucu))) return out;
  if (p && hasActiveContract(p)) out.push("süren sözleşme kaydı var");
  if (q.contract === "Evet") out.push("sözleşme veya izin olabilir");
  if (q.share === "Evet") out.push("taşınmazda payı olabilir");
  if (q.building === "Başkasına ait") out.push("yapı başkasına ait olabilir");
  return out;
}

/* ---------- köyden çıkmadan: yalnız yerinde tamamlanabilecek eksikler ---------- */
export function fieldGaps(p, r) {
  if (!touched(r) || (r.status === "completed" && !r.saha.revisit?.required)) return [];
  const g = [], res = str(r.report.tespitSonucu), occ = OCCUPIED.includes(res), n = (r.saha.photoMeta || []).length;
  if (!res) g.push([10, "sonuç seçilmedi"]);
  if (occ && !n) g.push([9, "fotoğraf yok"]);
  if (occ && !str(r.report.kullaniciAdi)) g.push([8, "kullanan sorulmadı"]);
  if (occ && !str(r.report.imzaDurumu)) g.push([7, "imza sorulmadı"]);
  if (res === "Kısmen işgalli" && !str(r.report.kullanimAlani)) g.push([6, "alan ölçülmedi"]);
  if (!r.saha.gps) g.push([5, "konum alınmadı"]);
  if (res && !occ && !n) g.push([3, "fotoğraf yok"]);
  if (r.saha.revisit?.required) g.push([2, `tekrar: ${r.saha.revisit.reason}`]);
  return g;
}

/* ---------- yakınlık ve rota ---------- */
export function navTarget(p, r, from) {
  const e = r?.saha?.entryPoint;
  if (e && Number.isFinite(e.lat)) return [e.lon, e.lat];
  const g = geometry(p);
  if (!g.length) return null;
  if (from && !inside(from, g)) return nearestBorder(from, g).p;
  const c = centroid(g);
  return inside(c, g) ? c : g[0];
}
export const navUrl = (t, ios) => ios ? `https://maps.apple.com/?daddr=${t[1].toFixed(6)},${t[0].toFixed(6)}&dirflg=d` : `https://www.google.com/maps/dir/?api=1&destination=${t[1].toFixed(6)},${t[0].toFixed(6)}`;
/** En yakın komşu sırası + 2-opt düzeltmesi (kuş uçuşu). */
export function planRoute(start, items, limit = 12) {
  const left = items.slice(), out = []; let at = start;
  while (left.length && out.length < limit) { let b = 0, bd = Infinity; left.forEach((x, i) => { const d = distance(at, x.at); if (d < bd) { bd = d; b = i; } }); const x = left.splice(b, 1)[0]; out.push(x); at = x.at; }
  const P = i => i < 0 ? start : out[i].at;
  for (let again = true, n = 0; again && n < 50; n++) {
    again = false;
    for (let i = 0; i < out.length - 1; i++) for (let j = i + 1; j < out.length; j++) {
      const next = j + 1 < out.length ? out[j + 1].at : null;
      const a = distance(P(i - 1), P(i)) + (next ? distance(P(j), next) : 0), b = distance(P(i - 1), P(j)) + (next ? distance(P(i), next) : 0);
      if (b < a - .5) { out.splice(i, j - i + 1, ...out.slice(i, j + 1).reverse()); again = true; }
    }
  }
  let prev = start;
  return out.map(x => { const leg = distance(prev, x.at); prev = x.at; return { ...x, leg }; });
}

/* ---------- METS paketi ---------- */
export function readPackage(x) {
  if (x?.app !== "METS_SAHA_PAKETI" || !Array.isArray(x.properties)) throw Error("Bu dosya bir METS saha paketi değil.");
  const ids = new Set();
  for (const p of x.properties) {
    if (!p || typeof p !== "object" || p.id == null || p.id === "") throw Error("Pakette kimliği olmayan taşınmaz var; masaüstünden yeniden oluşturun.");
    p.id = String(p.id);
    if (ids.has(p.id)) throw Error(`Pakette aynı kimlik iki kez geçiyor (${p.id}).`);
    ids.add(p.id);
  }
  const { properties, app, ...info } = x;
  const places = [...new Set(properties.map(p => p.ilce).filter(Boolean))];
  return { id: String(x.packageId || `METS-${Date.now()}`), kind: "mets", name: x.scope?.neighborhood ? `${x.scope.neighborhood} (METS)` : `METS ${places.slice(0, 2).join(", ")}${places.length > 2 ? "…" : ""}`.trim(), info, createdAt: x.createdAt || "", loadedAt: new Date().toISOString(), properties };
}
const noOf = p => [p.tasinmazNo, p.zeminId].map(v => String(v ?? "").trim()).filter(Boolean);
const spot = p => p.parsel ? [p.ilce, p.mahalle].map(placeName).concat(String(p.ada ?? "").trim().replace(/^0+(?=\d)/, ""), String(p.parsel).trim().replace(/^0+(?=\d)/, "")).join("|") : "";
/** Yeni listedeki her taşınmazın eski listedeki karşılığı: önce kimlik, sonra taşınmaz no, sonra ilçe+mahalle+ada+parsel (tekse). */
export function matchLists(old, next) {
  const id = new Map(), no = new Map(), at = new Map(), nextAt = new Map(), used = new Set(), out = new Map();
  for (const o of old) { id.set(o.id, o); if (o.srcId) id.set(o.srcId, o); for (const n of noOf(o)) no.set(n, no.has(n) ? null : o); const k = spot(o); if (k) at.set(k, at.has(k) ? null : o); }
  for (const p of next) { const k = spot(p); if (k) nextAt.set(k, (nextAt.get(k) || 0) + 1); }
  const take = (p, o) => { if (o && !used.has(o) && !out.has(p)) { used.add(o); out.set(p, o); } };
  for (const p of next) { const o = id.get(p.id); if (o && (!spot(o) || !spot(p) || spot(o) === spot(p))) take(p, o); }
  for (const p of next) for (const n of noOf(p)) take(p, no.get(n));
  for (const p of next) { const k = spot(p), o = k && nextAt.get(k) === 1 ? at.get(k) : null; if (o && !(noOf(o).length && noOf(p).length && !noOf(p).some(n => noOf(o).includes(n)))) take(p, o); }
  // Son adım: taraflardan birinin ilçesi boşsa mahalle+ada+parsel ile (iki tarafta da tekilse) eşleştir
  const spotNoIlce = p => { const m = placeName(p?.mahalle), a = str(p?.ada), pr = str(p?.parsel); return m && pr ? [m, a, pr].join("|") : ""; };
  const oldNoI = new Map(), nextNoI = new Map();
  for (const o of old) if (!used.has(o)) { const k = spotNoIlce(o); if (k) oldNoI.set(k, oldNoI.has(k) ? null : o); }
  for (const p of next) if (!out.has(p)) { const k = spotNoIlce(p); if (k) nextNoI.set(k, (nextNoI.get(k) || 0) + 1); }
  for (const p of next) {
    if (out.has(p)) continue;
    const k = spotNoIlce(p), o = k && nextNoI.get(k) === 1 ? oldNoI.get(k) : null;
    if (!o) continue;
    const i1 = placeName(o.ilce), i2 = placeName(p.ilce);
    if (i1 && i2 && i1 !== i2) continue;
    if (i1 && i2) continue; // ikisi de doluysa önceki adımda denenmişti
    if (noOf(o).length && noOf(p).length && !noOf(p).some(n => noOf(o).includes(n))) continue;
    take(p, o);
  }
  return out;
}
/** Listeyi yeniler; telefondaki kayıtların bağlı olduğu kimlik ve elle eklenen KML korunur. */
export function mergePackage(old, next) {
  const m = matchLists(old.properties, next.properties), kept = new Set([...m.values()].map(o => o.id)), taken = new Set(kept);
  const properties = next.properties.map(p => {
    const o = m.get(p), q = { ...p, srcId: p.srcId || p.id };
    if (o) { q.id = o.id; if (o.kml?.mobileAddedAt && geometry(o).length && !(geometry(p).length && !kmlNeedsReview(p))) { q.geometry = o.geometry; q.kml = o.kml; const hs = parcelHoles(o); if (hs.length) q.holes = hs; else delete q.holes; if (o.extraParts?.length) q.extraParts = o.extraParts; else delete q.extraParts; } if (o.contracts?.length) q.contracts = mergeContracts(o.contracts, q.contracts || [], "add"); if (q.hazinePayi === undefined || q.hazinePayi === "") { if (o.hazinePayi != null && o.hazinePayi !== "") q.hazinePayi = o.hazinePayi; } if (!str(q.cinsi) && str(o.cinsi)) q.cinsi = o.cinsi; }
    else { while (taken.has(q.id)) q.id += "+"; taken.add(q.id); }
    return q;
  });
  return { ...next, id: old.id, exportId: next.kind === "mets" ? next.exportId || next.id : old.exportId, kind: next.kind === "mets" || old.kind === "mets" ? "mets" : "excel", name: old.name, loadedAt: new Date().toISOString(), properties, dropped: old.properties.filter(o => !kept.has(o.id)) };
}
export function kmlUpdates(pkg) {
  return pkg.properties.filter(p => p.kml?.mobileAddedAt && geometry(p).length).map(p => ({ propertyId: p.srcId || p.id, key: p.key, il: p.il, ilce: p.ilce, mahalle: p.mahalle, ada: p.ada, parsel: p.parsel, zeminId: p.zeminId || "", tasinmazNo: p.tasinmazNo || "", geometry: geometry(p), kml: p.kml }));
}
/** Masaüstüne giden kayıt: v0.19/v0.20 sonuç dosyasıyla aynı alanlar (schemaVersion 4). */
export function exportRecord(r, photos, p) {
  const { signedText, dating, ...saha } = r.saha;
  if (dating) saha.dating = dating.map(({ photoId, ...d }) => d);
  saha.photoMeta = (saha.photoMeta || []).map(({ id, ...m }) => m);
  return { propertyId: p?.srcId || r.propertyId, key: p?.key ?? r.key, status: r.status, report: r.report, saha, photos, signature: r.signature, history: r.history };
}


/* ---------- 2.4.0: toplu yükleme, çok parçalı KML ve hızlı indeks ---------- */
export function detectDistrict(name = "") {
  const s = upper(String(name)).replace(/[İI]/g, "I").replace(/[Ğ]/g, "G").replace(/[Ü]/g, "U").replace(/[Ş]/g, "S").replace(/[Ö]/g, "O").replace(/[Ç]/g, "C");
  if (s.includes("AZIZIYE")) return "Aziziye";
  if (s.includes("YAKUTIYE")) return "Yakutiye";
  if (s.includes("PALANDOKEN")) return "Palandöken";
  return "";
}
export const parcelParts = p => Array.isArray(p?.extraParts) ? p.extraParts : [];
function ringBbox(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  return [minX, minY, maxX, maxY];
}
function bboxOverlap(a, b) {
  return !(a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]);
}
/** Aynı takbisno'lu birden çok poligonu birleştirir: üst üste binenlerde yuzolcumu'na en yakınını alır, ayrı yerlerdeyse tüm parçaları saklar. */
export function mergeKmlRows(rows) {
  const byTb = new Map(), out = [];
  for (const row of rows) {
    const tb = str(row.takbisno);
    if (!tb) { out.push(row); continue; }
    let arr = byTb.get(tb);
    if (!arr) { arr = []; byTb.set(tb, arr); }
    arr.push(row);
  }
  for (const [, arr] of byTb) {
    if (arr.length === 1 && !(arr[0].allRings?.length > 1)) { out.push(arr[0]); continue; }
    const base = arr[0];
    const target = parseNumber(base.yuzolcumu);
    const cands = [];
    for (const row of arr) {
      const rings = row.allRings?.length ? row.allRings : [{ pts: row.geometry, holeCoords: row.holeCoords || [] }];
      for (const r of rings) {
        if (!r.pts || r.pts.length < 3) continue;
        cands.push({ pts: r.pts, holeCoords: r.holeCoords || [], area: polygonArea(r.pts, r.holeCoords || []), box: ringBbox(r.pts) });
      }
    }
    if (!cands.length) continue;
    // Üst üste binen kümeleri ayır; her kümeden hedef alana en yakın olanı (yoksa en büyüğü) seç
    const clusters = [];
    for (const c of cands) {
      const cl = clusters.find(k => k.some(x => bboxOverlap(x.box, c.box)));
      if (cl) cl.push(c); else clusters.push([c]);
    }
    const chosen = clusters.map(cl => {
      if (cl.length === 1) return cl[0];
      if (target > 0) return cl.reduce((b, x) => Math.abs(x.area - target) < Math.abs(b.area - target) ? x : b);
      return cl.reduce((b, x) => x.area > b.area ? x : b);
    }).sort((a, b) => b.area - a.area);
    out.push({
      ...base,
      geometry: chosen[0].pts,
      holeCoords: chosen[0].holeCoords,
      extraParts: chosen.slice(1).map(x => ({ geometry: x.pts, ...(x.holeCoords.length ? { holes: x.holeCoords } : {}) })),
      parts: chosen.length,
      holes: chosen.reduce((a, x) => a + x.holeCoords.length, 0)
    });
  }
  return out;
}
/** KML eşleştirme ve yakınlık denetimi için O(1) Map indeksi kurar. */
const normNo = v => str(v).replace(/^0+(?=\d)/, "");
export function createKmlIndex(props) {
  const byNo = new Map(), bySpot = new Map(), byNoIlce = new Map(), byAdaParsel = new Map(), byIlce = new Map();
  const push = (m, k, v) => { if (!k) return; let a = m.get(k); if (!a) { a = []; m.set(k, a); } a.push(v); };
  for (const p of props) {
    for (const id of [p.zeminId, p.tasinmazNo]) { const k = str(id); if (k) push(byNo, k, p); }
    const i = placeName(p.ilce), m = placeName(p.mahalle), a = normNo(p.ada), pr = normNo(p.parsel);
    if (m && pr) {
      push(bySpot, `${i}|${m}|${a}|${pr}`, p);
      push(byNoIlce, `${m}|${a}|${pr}`, p);
    }
    if (a && pr) push(byAdaParsel, `${a}|${pr}`, p);
    if (geometry(p).length) push(byIlce, i, { p, box: ringBbox(geometry(p)), c: centroid(geometry(p)) });
  }
  return { byNo, bySpot, byNoIlce, byAdaParsel, byIlce };
}
export function matchKmlFast(row, idx) {
  const tb = str(row.takbisno);
  if (tb) {
    const x = idx.byNo.get(tb);
    if (x?.length) return { items: x, sure: true, method: "takbisno" };
  }
  const pr = normNo(row.parsel);
  if (!pr) return { items: [], sure: false, method: "" };
  const i = placeName(row.ilce), m = placeName(row.mahalle), a = normNo(row.ada);
  if (i && m) {
    const x = idx.bySpot.get(`${i}|${m}|${a}|${pr}`);
    if (x?.length) return { items: x, sure: !!a, method: "ilce-mahalle-ada-parsel" };
  }
  if (m) {
    const x = idx.byNoIlce.get(`${m}|${a}|${pr}`);
    if (x?.length === 1) return { items: x, sure: false, method: "mahalle-ada-parsel" };
  }
  // Mahallesiz KML'de ada+parsel ile ara; tek aday varsa kontrol uyarısıyla ekle
  if (!m && a) {
    const x = idx.byAdaParsel.get(`${a}|${pr}`);
    if (x?.length === 1) return { items: x, sure: false, method: "ada-parsel" };
  }
  return { items: [], sure: false, method: "" };
}
export function applyKmlFast(row, p, sure, method, idx) {
  const holeCoords = Array.isArray(row.holeCoords) ? row.holeCoords : [];
  const extraParts = Array.isArray(row.extraParts) ? row.extraParts : [];
  const totalParts = 1 + extraParts.length;
  const totalArea = polygonArea(row.geometry, holeCoords) + extraParts.reduce((s, ep) => s + polygonArea(ep.geometry, ep.holes || []), 0);
  const tak = parseNumber(p.yuzolcumu), diff = tak ? Math.abs(totalArea - tak) / tak * 100 : null;
  const why = [];
  if (diff != null && diff > 10) why.push(`tapu alanından %${diff.toFixed(0)} farklı`);
  if (!sure) why.push("KML'de ilçe/mahalle/ada bilgisi eksik");
  if (totalParts > 1) why.push(`${totalParts} parçalı`);
  if (holeCoords.length) why.push(`${holeCoords.length} iç boşluk alandan düşüldü`);
  if (!str(p.cinsi) && str(row.cinsi)) p.cinsi = str(row.cinsi);
  const c = centroid(row.geometry);
  if (c[0] < 25 || c[0] > 46 || c[1] < 35 || c[1] > 43) why.push("konum Türkiye dışında");
  else if (idx?.byIlce) {
    const peers = idx.byIlce.get(placeName(p.ilce)) || [];
    if (peers.length > 1) {
      const far = peers.every(x => x.p === p || distance(c, x.c) > 80000);
      if (far) why.push("aynı ilçedeki diğer parsellere çok uzak");
    }
  }
  p.geometry = row.geometry;
  if (holeCoords.length) p.holes = holeCoords; else delete p.holes;
  if (extraParts.length) p.extraParts = extraParts; else delete p.extraParts;
  p.kml = {
    ...(p.kml || {}),
    status: why.length ? "review" : "matched",
    message: why.length ? `Kontrol edin: ${why.join(" · ")}` : "KML eşleşti",
    candidateCount: 1,
    invalidCount: 0,
    matchMethod: `mobile-${method}`,
    sourceFile: row.fileName || "",
    source: "TKGM/MEGSİS manuel KML",
    mobileAddedAt: new Date().toISOString(),
    areaDifferencePercent: diff == null ? null : Number(diff.toFixed(2)),
    takbisno: row.takbisno || "",
    parts: totalParts
  };
  return why;
}
/** Toplu yüklemede yalnızca dosyada bulunan mahalleleri günceller; düşen ama tespiti/KML'i/sözleşmesi olanları korur. */
export function mergeNeighborhoods(oldPkg, nextProps, recMap = null) {
  const mahs = new Set(nextProps.map(p => `${placeName(p.ilce)}|${placeName(p.mahalle)}`));
  const inScope = [], keptOther = [];
  for (const o of (oldPkg?.properties || [])) {
    if (mahs.has(`${placeName(o.ilce)}|${placeName(o.mahalle)}`)) inScope.push(o);
    else keptOther.push(o);
  }
  const mergedScope = mergePackage({ ...(oldPkg || {}), properties: inScope }, { ...(oldPkg || {}), properties: nextProps });
  const keepDropped = [], goneDropped = [];
  for (const o of (mergedScope.dropped || [])) {
    const rec = recMap?.get(o.id);
    if (touched(rec) || o.kml?.mobileAddedAt || o.contracts?.length) keepDropped.push(o);
    else goneDropped.push(o);
  }
  const seenIds = new Set(keptOther.map(p => p.id));
  const outScope = [...mergedScope.properties, ...keepDropped].map(p => {
    const q = { ...p };
    if (seenIds.has(q.id)) { let k = 2; while (seenIds.has(`${q.id}_${k}`)) k++; q.id = `${q.id}_${k}`; }
    seenIds.add(q.id);
    return q;
  });
  return {
    ...oldPkg,
    properties: [...keptOther, ...outScope],
    loadedAt: new Date().toISOString(),
    keptCount: keepDropped.length,
    goneCount: goneDropped.length
  };
}
