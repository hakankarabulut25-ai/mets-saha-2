// METS Saha 2 — çekirdek: biçimler, alan/mesafe hesabı, KML, doğrulama, METS dosya biçimi.
// Bu dosya ekrana dokunmaz; bütün hesaplar burada durur.

export const VERSION = "2.0.0";
export const MAX_PHOTOS = 12;
export const RESULTS = ["Boş-kullanılmıyor", "İşgalli", "Kısmen işgalli", "Kamu kullanımında", "Sınır ihtilafı", "Yerinde tespit edilemedi"];
export const OCCUPIED = ["İşgalli", "Kısmen işgalli"];
export const USES = ["Tarım", "Konut", "Ticaret", "Depo", "Bahçe", "Hayvancılık", "Otopark", "Yol/Geçiş", "Diğer"];
export const SIGN_STATES = ["İmzalandı", "İmzadan imtina etti", "Kullanıcı bulunamadı", "İmza alınmadı / gerekli değil"];
export const REVISIT_REASONS = ["Kullanıcı bulunamadı", "Sınır belirsiz", "Fotoğraf / delil eksik", "KML kontrol gerekli", "Ulaşım / hava engeli", "Kurum / belge teyidi gerekli", "Diğer"];
export const NOTE_TAGS = ["Araç girmez", "Muhtarla git", "Çit / kapı var", "Dere / geçiş engeli", "Telefon çekmiyor", "Giriş noktası önemli"];
export const OFFICE_TASKS = ["TCKN araştır", "KML kontrol", "İzin araştır", "Dosya incele", "Hukuki değerlendirme", "İmar / kurum araştırması"];
export const PHOTO_TYPES = ["Genel görünüm", "İşgal alanı", "Yapı", "Sınır", "Giriş", "Diğer"];
export const GPS_FRESH_MS = 120000;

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
export function polygonArea(points) {
  if (!points || points.length < 3) return 0;
  const q = local(points); let s = 0;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) s += q[j][0] * q[i][1] - q[i][0] * q[j][1];
  return Math.abs(s) / 2;
}
export function centroid(points) {
  if (!points.length) return null;
  const q = local(points); let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) { const f = q[j][0] * q[i][1] - q[i][0] * q[j][1]; a += f; cx += (q[j][0] + q[i][0]) * f; cy += (q[j][1] + q[i][1]) * f; }
  if (Math.abs(a) < 1e-9) return points[0];
  const k = scaleAt(points.reduce((s, p) => s + p[1], 0) / points.length);
  return [points[0][0] + cx / (3 * a) / k.x, points[0][1] + cy / (3 * a) / k.y];
}
export function inside(pt, points) {
  let r = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) r = !r;
  }
  return r;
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
export function distanceToParcel(pt, points) {
  if (!points.length) return Infinity;
  if (inside(pt, points)) return 0;
  return nearestBorder(pt, points).d;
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
export function checkDrawing(pts, parcel) {
  const area = polygonArea(pts), total = polygonArea(parcel), percent = total ? area / total * 100 : null;
  let problem = "";
  if (pts.length < 3) problem = "En az 3 köşe gerekli.";
  else if (selfCrosses(pts)) problem = "Çizgiler birbirini kesiyor.";
  else if (parcel.length) {
    const out = p => !inside(p, parcel) && nearestBorder(p, parcel).d > 1;
    for (let i = 0; i < pts.length && !problem; i++) for (let t = 0; t < 1; t += .1) {
      const b = pts[(i + 1) % pts.length];
      if (out([pts[i][0] + (b[0] - pts[i][0]) * t, pts[i][1] + (b[1] - pts[i][1]) * t])) { problem = "Çizim parsel sınırını aşıyor."; break; }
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
    const rings = [...pm.getElementsByTagName("Polygon")].map(poly => {
      const outer = poly.getElementsByTagName("outerBoundaryIs")[0] || poly;
      let pts = (outer.getElementsByTagName("coordinates")[0]?.textContent || "").trim().split(/\s+/).map(s => s.split(",").slice(0, 2).map(Number)).filter(a => a.length === 2 && a.every(Number.isFinite));
      if (pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts = pts.slice(0, -1);
      return { pts, holes: poly.getElementsByTagName("innerBoundaryIs").length };
    }).filter(r => r.pts.length >= 3).sort((a, b) => polygonArea(b.pts) - polygonArea(a.pts));
    if (!rings.length) continue;
    const data = new Map();
    for (const d of pm.getElementsByTagName("Data")) data.set(key(d.getAttribute("name")), (d.getElementsByTagName("value")[0]?.textContent || "").trim());
    for (const d of pm.getElementsByTagName("SimpleData")) data.set(key(d.getAttribute("name")), (d.textContent || "").trim());
    const get = (...n) => { for (const x of n) { const v = data.get(key(x)); if (v) return v; } return ""; };
    const name = (pm.getElementsByTagName("name")[0]?.textContent || "").trim(), m = name.match(/(\d+)\s*[-/ ]?\s*ada\s*[-/ ]?\s*(\d+)/i);
    rows.push({
      geometry: rings[0].pts, parts: rings.length, holes: rings.reduce((a, r) => a + r.holes, 0), fileName, name,
      takbisno: get("takbisno", "zeminid", "zemin no", "taşınmaz no", "tasinmazno"), il: get("idari_il_ad", "il"),
      ilce: get("idari_ilce_ad", "ilçe", "ilce"), mahalle: get("idari_mahalle_ad", "mahalle", "mahallesi"),
      ada: get("tapu_bilgileri_ada_no", "ada", "ada no") || m?.[1] || "", parsel: get("tapu_bilgileri_parsel_no", "parsel", "parselno", "parsel no") || m?.[2] || "",
      yuzolcumu: get("yuzolcumu", "yüzölçümü", "alan")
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
  const why = [], area = polygonArea(row.geometry), tak = parseNumber(p.yuzolcumu), diff = tak ? Math.abs(area - tak) / tak * 100 : null;
  if (diff != null && diff > 10) why.push(`tapu alanından %${diff.toFixed(0)} farklı`);
  if (!sure) why.push("KML'de ilçe/mahalle/ada bilgisi eksik");
  if (row.parts > 1) why.push(`${row.parts} parçalı, en büyüğü alındı`);
  if (row.holes) why.push("içinde boşluk (ada) var");
  const c = centroid(row.geometry), ref = others.filter(o => o !== p && geometry(o).length && placeName(o.ilce) === placeName(p.ilce)).map(o => distance(c, centroid(geometry(o)))).sort((a, b) => a - b);
  if (c[0] < 25 || c[0] > 46 || c[1] < 35 || c[1] > 43) why.push("konum Türkiye dışında");
  else if (ref.length && ref[0] > 80000) why.push("aynı ilçedeki diğer parsellere çok uzak");
  p.geometry = row.geometry;
  p.kml = { ...(p.kml || {}), status: why.length ? "review" : "matched", message: why.length ? `Kontrol edin: ${why.join(" · ")}` : "KML eşleşti", candidateCount: 1, invalidCount: 0, matchMethod: `mobile-${method}`, sourceFile: row.fileName, source: "TKGM/MEGSİS manuel KML", mobileAddedAt: new Date().toISOString(), areaDifferencePercent: diff == null ? null : Number(diff.toFixed(2)), takbisno: row.takbisno };
  return why;
}
export const kmlNeedsReview = p => geometry(p).length > 0 && !!p.kml?.status && !["MATCHED", "ESLESTI", "EŞLEŞTİ"].includes(String(p.kml.status).toLocaleUpperCase("en-US"));

/* ---------- kayıtlar ---------- */
export const newRecord = p => ({ propertyId: p.id, key: p.key ?? p.id, status: "draft", report: clone(p.report) || {}, saha: {}, signature: "", history: (Array.isArray(p.history) ? p.history : []).map(normHistory).filter(Boolean) });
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
  return occupantIn(r?.report ?? p.report) || drawing(r).length > 0 || occupantIn(last?.report) || (!r && occupantIn((p.history || []).at(-1)?.report));
}
export const isUnexported = r => touched(r) && !(r.saha.lastExportedAt && r.saha.lastExportedAt >= (r.saha.updatedAt || ""));
export const signText = r => JSON.stringify([r.report, drawing(r)]);

export function snapshot(r, source = "METS Saha") {
  return { id: `H-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, at: r.saha?.completedAt || new Date().toISOString(), source, report: clone(r.report), occupationAreaM2: Number(r.saha?.occupationAreaM2) || null, occupationPercent: Number(r.saha?.occupationPercent) || null, photos: [], photoCount: r.saha?.photoMeta?.length || 0 };
}
const snapKey = s => JSON.stringify([s.report, s.occupationAreaM2]);
export function pushHistory(r, snap) {
  const last = r.history.at(-1);
  if (last && snapKey(last) === snapKey(snap)) return false;
  r.history = [...r.history, snap].slice(-12);
  return true;
}
const DRAW_KEYS = ["occupationGeometry", "occupationAreaM2", "occupationPercent", "parcelKmlAreaM2", "occupationMeasuredAt", "occupationMethod", "occupationAreaSynced"];
export function clearDrawing(r) { for (const k of DRAW_KEYS) delete r.saha[k]; }
export function clearOccupant(r) { for (const k of OCC_FIELDS) r.report[k] = k === "kullanimAmaclari" ? [] : ""; clearDrawing(r); }

/** Tamamlama denetimi. errors: tamamlamayı engeller · warnings: onay ister. */
export function validate(p, r, photoCount) {
  const errors = [], warnings = [], rep = r.report, res = str(rep.tespitSonucu), occ = OCCUPIED.includes(res), g = r.saha.gps;
  const area = parseNumber(rep.kullanimAlani), total = parseNumber(p.yuzolcumu) || polygonArea(geometry(p));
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
    if (d.length) { const c = checkDrawing(d, geometry(p)); if (c.problem) errors.push(`İşgal çizimi: ${c.problem}`); }
    else if (res === "Kısmen işgalli" && geometry(p).length) warnings.push("İşgal alanı haritada çizilmedi");
  }
  if (!photoCount) warnings.push("Fotoğraf yok");
  if (!g) warnings.push("Konum kaydedilmedi");
  else if (geometry(p).length) { const d = distanceToParcel([g.lon, g.lat], geometry(p)); if (d > Math.max(50, (g.accuracy || 0) * 2)) warnings.push(`Kayıtlı konum parselden ${fmtDist(d)} uzakta`); }
  if (kmlNeedsReview(p)) warnings.push("Parsel sınırı (KML) kontrol bekliyor");
  if (str(rep.imzaDurumu) === "İmzalandı" && !r.signature) warnings.push("“İmzalandı” seçili ama imza yok");
  if (r.signature && r.saha.signedText && r.saha.signedText !== signText(r)) warnings.push("İmzadan sonra bilgiler değişti");
  return { errors, warnings };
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
/** Aynı paket yeniden yüklenirken telefonda eklenen KML'leri korur. */
export function mergePackage(old, next) {
  const by = new Map(old.properties.map(p => [p.id, p]));
  for (const p of next.properties) { const o = by.get(p.id); if (o?.kml?.mobileAddedAt && geometry(o).length && !(geometry(p).length && !kmlNeedsReview(p))) { p.geometry = o.geometry; p.kml = o.kml; } }
  const ids = new Set(next.properties.map(p => p.id));
  next.dropped = old.properties.filter(p => !ids.has(p.id));
  return { ...next, name: old.name, loadedAt: new Date().toISOString() };
}
export function kmlUpdates(pkg) {
  return pkg.properties.filter(p => p.kml?.mobileAddedAt && geometry(p).length).map(p => ({ propertyId: p.id, key: p.key, il: p.il, ilce: p.ilce, mahalle: p.mahalle, ada: p.ada, parsel: p.parsel, zeminId: p.zeminId || "", tasinmazNo: p.tasinmazNo || "", geometry: geometry(p), kml: p.kml }));
}
/** Masaüstüne giden kayıt: v0.19/v0.20 sonuç dosyasıyla aynı alanlar (schemaVersion 4). */
export function exportRecord(r, photos) {
  const { signedText, ...saha } = r.saha;
  saha.photoMeta = (saha.photoMeta || []).map(({ id, ...m }) => m);
  return { propertyId: r.propertyId, key: r.key, status: r.status, report: r.report, saha, photos, signature: r.signature, history: r.history };
}
