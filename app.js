// METS Saha 2 — ekranlar
import * as C from "./core.js";
import * as S from "./store.js";
import { readXlsx, writeXlsx, guessColumns, rowsToProperties, FIELDS, CONTRACT_FIELDS, guessContractColumns, rowsToContracts } from "./excel.js";
import { openZip } from "./zip.js";
import { writeDocx } from "./docx.js";
import { stampJpeg } from "./exif.js";
import { Zip, ZipPassThrough, unzipSync, strToU8, strFromU8 } from "./fflate.js";

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const pref = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem("saha2-" + k)); localStorage.setItem("saha2-" + k, JSON.stringify(v)); } catch {} return v; };
const uuid = () => crypto.randomUUID?.() || [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
const nowIso = () => new Date().toISOString();

let packs = [], pkg = null, recs = new Map(), recsBy = new Map(), people = [], cur = null; // cur: açık tespit {p, r, base, dirty}
const ui = { sort: pref("sort") || "no", state: "all", q: "", ilce: "", mah: "", shown: 60 };
let showIdFull = false;
if (pref("sun")) document.body.classList.add("sun");

/* ---------- bildirim ve pencere ---------- */
let toastT;
function toast(t, ms = 3200) { const e = $("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove("on"), ms); }
function alarm(t, backup = true) { const e = $("#alarm"); e.hidden = false; e.innerHTML = `<b>KAYDEDİLEMEDİ</b><span>${esc(t)}</span>${backup ? '<button type="button" data-act="backup">Şimdi yedek al</button>' : ""}`; }
const alarmOff = () => { $("#alarm").hidden = true; };
/** Düğmeleri verilen pencereyi açar, basılan düğmenin değerini döndürür. */
function ask({ title, html = "", text = "", buttons = [["ok", "Tamam", "main"]], onOpen }) {
  const d = $("#dlg");
  if (d.open) d.close();
  d.innerHTML = `<h2>${esc(title)}</h2>${text ? `<p>${esc(text).replace(/\n/g, "<br>")}</p>` : ""}${html}<div class="dlg-btns">${buttons.map(([v, t, c = ""]) => `<button type="button" value="${v}" class="${c}">${esc(t)}</button>`).join("")}</div>`;
  return new Promise(ok => {
    const end = v => { d.onclick = d.oncancel = null; if (d.open) d.close(); ok(v); };
    d.onclick = e => { const b = e.target.closest(".dlg-btns button"); if (b && !b.disabled) end(b.value); };
    d.oncancel = e => { e.preventDefault(); end(""); };
    d.showModal(); d.scrollTop = 0;
    onOpen?.(d, end);
  });
}
const confirmBox = (title, text, yes, cls = "main", no = "Vazgeç") => ask({ title, text, buttons: [["", no], ["1", yes, cls]] }).then(Boolean);

/* ---------- konum ---------- */
let gps = null, watch = null, gpsErr = "";
const here = () => gps ? [gps.lon, gps.lat] : null;
const freshGps = () => gps && Date.now() - Date.parse(gps.at) <= C.GPS_FRESH_MS ? gps : null;
function gotGps(p) {
  gps = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, at: new Date(Math.min(Date.now(), p.timestamp || Date.now())).toISOString() };
  gpsErr = ""; pref("gps", true); onGps();
}
function startGps() {
  if (!navigator.geolocation || watch !== null) return;
  watch = navigator.geolocation.watchPosition(gotGps, e => {
    gpsErr = e.code === 1 ? "Konum izni kapalı. iPhone: Ayarlar › Gizlilik ve Güvenlik › Konum Servisleri › Safari Siteleri." : "Konum alınamıyor; açık alana çıkın.";
    if (e.code === 1) { pref("gps", false); stopGps(); }
    onGps();
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}
function stopGps() { if (watch !== null) navigator.geolocation.clearWatch(watch); watch = null; }
/** Yeni ölçüm bekler; kaba ise birkaç saniye daha iyisini arar. */
async function needGps(ms = 15000) {
  const t0 = Date.now(), fresh = () => gps && Date.parse(gps.at) >= t0 - 5000 ? gps : null; let best = null;
  gpsErr = ""; startGps(); navigator.geolocation?.getCurrentPosition(gotGps, () => {}, { enableHighAccuracy: true, maximumAge: 0, timeout: ms });
  while (Date.now() - t0 < ms && !gpsErr) { const g = fresh(); if (g && (!best || g.accuracy < best.accuracy)) best = g; if (best && (best.accuracy <= 15 || Date.now() - t0 > 6000)) break; await new Promise(r => setTimeout(r, 200)); }
  if (!best) throw Error(gpsErr || "Konum alınamadı; açık alanda yeniden deneyin.");
  return best;
}
/** Kamera veya kilit sonrası donan konum izlemeyi yeniden başlatır. */
setInterval(() => { if (watch !== null && gpsWanted() && (!gps || Date.now() - Date.parse(gps.at) > 20000)) { stopGps(); startGps(); } }, 10000);
async function goodGps(p) {
  const g = await needGps(), at = [g.lon, g.lat], d = C.geometry(p).length ? C.distanceToParcel(at, C.geometry(p), C.parcelHoles(p)) : 0;
  if (g.accuracy > C.GPS_COARSE && !await confirmBox("Konum çok kaba", `Hata payı ±${Math.round(g.accuracy)} m. Açık alanda bekleyip yeniden deneyin. Hep böyleyse iPhone Ayarlar'da bu uygulama veya Safari için “Kesin Konum” açık olmalı.`, "Yine de kaydet")) return null;
  if (d > C.farLimit(g.accuracy) && !await confirmBox("Parselden uzaktasınız", `Parsel sınırına ${C.fmtDist(d)}. Konum yine de kaydedilsin mi?`, "Yine de kaydet")) return null;
  return g;
}
const gpsWanted = () => !document.hidden && pkg && (view === "map" || view === "rec" || view === "work" || (view === "list" && ui.sort !== "no"));
let gpsAt = 0, gpsPos = null;
function onGps() {
  if (view === "map") drawMe();
  if (view === "rec") { renderPlace(); renderWays(); }
  if (view === "list" && ui.sort !== "no" && gps) { const far = !gpsPos || C.distance(gpsPos, here()) > 15; if (far && Date.now() - gpsAt > 4000) { gpsAt = Date.now(); gpsPos = here(); renderRows(); } }
}

/* ---------- veri ---------- */
const recOf = p => recs.get(p.id);
const place = () => pkg ? pkg.properties.filter(p => (!ui.ilce || p.ilce === ui.ilce) && (!ui.mah || p.mahalle === ui.mah)) : [];
const label = p => `${p.ada || "—"} / ${p.parsel || "—"}`;
const placeText = () => [ui.ilce, ui.mah].filter(Boolean).join(" · ") || "Bütün taşınmazlar";
async function usePackage(id) {
  pkg = packs.find(x => x.id === id) || null;
  recs = pkg ? recsBy.get(pkg.id) || new Map() : new Map(); if (pkg) recsBy.set(pkg.id, recs);
  pref("pkg", pkg?.id || "");
  const f = pref("place-" + pkg?.id) || {}, P = pkg?.properties || [];
  ui.ilce = P.some(p => p.ilce === f.ilce) ? f.ilce : "";
  ui.mah = P.some(p => p.mahalle === f.mah && p.ilce === (ui.ilce || p.ilce)) ? f.mah : "";
  ui.state = "all"; ui.q = ""; ui.shown = 60; picked.clear(); mapFit = true; filesDot();
}
async function loadAll() { recsBy = new Map(); for (const x of packs) recsBy.set(x.id, await S.records(x.id)); }
const everyRec = () => packs.flatMap(x => [...(recsBy.get(x.id) || new Map()).values()].map(r => ({ pack: x, r, p: x.properties.find(p => p.id === r.propertyId) })).filter(e => e.p));
async function store(list, opt, id = pkg.id) {
  try { await S.saveRecords(id, list, opt); alarmOff(); }
  catch (e) { alarm(/quota|space|large/i.test(`${e.name} ${e.message}`) ? "Telefonda yer kalmamış olabilir. Uygulamayı kapatmadan yedek alın." : `${e.message} Uygulamayı kapatmadan yedek alın.`); throw e; }
  if (!recsBy.has(id)) recsBy.set(id, new Map()); for (const r of list) recsBy.get(id).set(r.propertyId, r);
  filesDot();
}
function filesDot() { $("#filesDot").hidden = !everyRec().some(e => C.isUnexported(e.r)); $("#workDot").hidden = !everyRec().some(e => dueOf(e.r).some(d => !d.wait && C.daysLeft(d.due) <= 3)); }

/* ---------- sayfalar ---------- */
let view = "";
const ROUTES = { menu: "menu", isler: "work", liste: "list", harita: "map", dosya: "files", t: "rec" };
async function route() {
  const [, name, id] = location.hash.split("/"), next = ROUTES[name] || "menu";
  if (view === "rec" && cur) await leaveRecord();
  if (next === "rec") { const p = pkg?.properties.find(x => x.id === decodeURIComponent(id || "")); if (!p) { location.replace("#/liste"); return; } openRecord(p); }
  if (view === "list") ui.scroll = scrollY;
  if (draw && next !== "map") { draw = null; draft?.remove(); draft = null; mapFit = true; }
  view = next; document.body.classList.toggle("drawing", !!draw);
  for (const v of ["menu", "list", "map", "work", "files", "rec"]) $(`#v-${v}`).hidden = v !== view;
  document.body.dataset.view = view;
  $$("#tabs a").forEach(a => a.toggleAttribute("aria-current", a.dataset.tab === view));
  if (view === "list") { renderList(); scrollTo(0, ui.scroll || 0); } else scrollTo(0, 0);
  if (view === "map") showMap();
  if (view === "menu") renderMenu();
  if (view === "files") renderFiles();
  if (view === "work") renderWork();
  if (gpsWanted() && pref("gps")) startGps(); else if (!gpsWanted()) stopGps();
}
const swap = h => location.replace(h); // geçmişte iz bırakmadan ekran değiştirir
const go = h => { if (location.hash === h) route(); else location.hash = h; };

function renderMenu() {
  const v = $("#v-menu"); if (!v) return;
  const P = pkg ? place() : [], n = pkg ? counts(P) : { todo: 0, draft: 0, done: 0, revisit: 0 };
  const geoN = pkg ? P.filter(p => C.geometry(p).length).length : 0;
  const all = everyRec(), unexp = all.filter(e => C.isUnexported(e.r)).length;
  const dueN = all.reduce((a, e) => a + dueOf(e.r).filter(d => !d.wait).length, 0);
  const gaps = pkg ? placed().filter(e => C.fieldGaps(e.p, e.r).length).length : 0;
  const workTxt = !pkg ? "Önce liste ekleyin" : dueN ? `${dueN} yakın süre` : gaps ? `${gaps} parselde eksik` : "Bekleyen kritik iş yok";
  const fileTxt = !pkg ? "Taşınmaz listesi ekle" : unexp ? `${unexp} aktarılmamış tespit` : "Yedek ve dışa aktarım";
  v.innerHTML = `<header class="files-h"><div><h1>METS Saha</h1><span class="menu-sub">${esc(pkg ? `${pkg.name} · ${placeText()}` : "Taşınmaz listesi eklenmedi")}</span></div><span class="ver-badge">v${esc(C.VERSION)}</span></header>
  <section class="sec">
    <div class="menu-grid">
      <a class="menu-card" href="#/liste"><b>Parseller</b><span>${pkg ? `${n.done} / ${P.length} tamamlandı` : "Liste yok"}</span></a>
      <a class="menu-card" href="#/harita"><b>Harita</b><span>${pkg ? `${geoN} parselin sınırı var` : "Sınır yok"}</span></a>
      <a class="menu-card${dueN || gaps ? " warn" : ""}" href="#/isler"><b>İşler</b><span>${esc(workTxt)}</span></a>
      <a class="menu-card${unexp ? " warn" : ""}" href="#/dosya"><b>Dosyalar</b><span>${esc(fileTxt)}</span></a>
    </div>
  </section>
  <section class="sec">
    <div class="btns">
      <button type="button" data-act="toggleSun" aria-pressed="${document.body.classList.contains("sun")}">Güneş modu</button>
      <button type="button" data-act="checkUpd">Sürüm kontrol et</button>
    </div>
    <p class="hint" id="updHint">Yüklü sürüm: <b>v${esc(C.VERSION)}</b>${waiting ? " · Yeni sürüm indirilmiş, yenilemeye hazır." : ""}</p>
  </section>`;
}
/* ---------- Parseller ---------- */
const COLOR = { todo: "#ffd21f", draft: "#3f8cff", done: "#1fb866", revisit: "#f0379a" };
function shape(p, st, size = 46) {
  const g = C.geometry(p);
  if (!g.length) return `<svg class="shape none" viewBox="0 0 46 46" width="${size}" height="${size}" aria-hidden="true"><rect x="7" y="7" width="32" height="32" rx="3"/><path d="M18 18l10 10M28 18L18 28"/></svg>`;
  const k = Math.cos(g[0][1] * Math.PI / 180), xs = g.map(q => q[0] * k), ys = g.map(q => -q[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, s = 36 / Math.max(w, h, 1e-9), ox = (46 - w * s) / 2, oy = (46 - h * s) / 2;
  return `<svg class="shape ${st}" viewBox="0 0 46 46" width="${size}" height="${size}" aria-hidden="true"><polygon points="${g.map((q, i) => `${(ox + (xs[i] - x0) * s).toFixed(1)},${(oy + (ys[i] - y0) * s).toFixed(1)}`).join(" ")}"/></svg>`;
}
const counts = P => { const n = { todo: 0, draft: 0, done: 0, revisit: 0 }; for (const p of P) n[C.stateOf(recOf(p))]++; return n; };
function renderList() {
  const v = $("#v-list");
  if (!pkg) { v.innerHTML = `<div class="empty"><h1>Taşınmaz listesi yok</h1><p>METS saha paketini veya Excel listenizi ekleyerek başlayın.</p><button class="main" data-act="add">Dosya ekle</button></div>`; return; }
  const P = place(), n = counts(P), pc = P.length ? n.done / P.length * 100 : 0;
  v.innerHTML = `<header class="top"><button class="place" data-act="place"><span>${esc(pkg.name)}</span><b>${esc(placeText())}</b></button>
    <div class="prog" role="img" aria-label="${P.length} taşınmazın ${n.done} tanesi tamamlandı"><i style="width:${pc}%"></i></div>
    <p class="prog-t"><b>${n.done}</b> / ${P.length} tamamlandı</p></header>${backupNote()}
    <div class="tools"><input id="q" type="search" inputmode="search" placeholder="Ada, parsel veya mahalle ara" value="${esc(ui.q)}" aria-label="Ara" autocomplete="off">
    <div class="seg" role="group" aria-label="Sıralama">${[["no", "Ada / parsel"], ["near", "En yakın"], ["route", "Rota"]].map(([k, t]) => `<button data-act="sort" data-v="${k}" aria-pressed="${ui.sort === k}">${t}</button>`).join("")}</div>
    <div class="chips" role="group" aria-label="Durum">${[["all", "Hepsi", P.length], ["todo", "Yapılmadı", n.todo], ["draft", "Taslak", n.draft], ["revisit", "Tekrar", n.revisit], ["done", "Tamam", n.done], ...(P.some(p => C.isDue(recOf(p))) ? [["due", "Yılı dolan", P.filter(p => C.isDue(recOf(p))).length]] : [])].map(([k, t, c]) => `<button data-act="state" data-v="${k}" aria-pressed="${ui.state === k}">${k === "all" ? "" : `<i class="dot ${k}"></i>`}${t} <em>${c}</em></button>`).join("")}</div></div>
    <div id="rows"></div>`;
  renderRows();
}
const byNo = (a, b) => String(a.ilce).localeCompare(String(b.ilce), "tr") || String(a.mahalle).localeCompare(String(b.mahalle), "tr") || String(a.ada).localeCompare(String(b.ada), "tr", { numeric: true }) || String(a.parsel).localeCompare(String(b.parsel), "tr", { numeric: true });
const openWork = p => C.stateOf(recOf(p)) !== "done" || C.isDue(recOf(p));
function backupNote() { const t = everyRec().filter(e => C.touched(e.r)), last = t.reduce((a, e) => (e.r.saha.updatedAt || "") > a ? e.r.saha.updatedAt : a, ""), b = pref("backupAt") || "", first = t.reduce((a, e) => { const u = e.r.saha.updatedAt || ""; return u > b && (!a || u < a) ? u : a; }, ""); if (!first || last <= b || Date.now() - Date.parse(first) < 2 * 864e5) return ""; return `<button class="warnbar" data-act="backup">${Math.floor((Date.now() - Date.parse(first)) / 864e5)} gündür yedeklenmemiş kayıt var. Şimdi yedek al</button>`; }
function listRows() {
  const q = C.upper(ui.q).replace(/\s*\/\s*/g, "/");
  const P = place().filter(p => (ui.state === "all" || (ui.state === "due" ? C.isDue(recOf(p)) : C.stateOf(recOf(p)) === ui.state)) && (!q || C.upper(`${p.ada}/${p.parsel} ${p.mahalle} ${p.ilce} ${p.tasinmazNo || ""} ${p.zeminId || ""}`).includes(q)));
  const me = here();
  if (ui.sort === "no" || !me) return { rows: P.sort(byNo).map(p => ({ p })), note: ui.sort === "no" ? "" : gpsErr || "Konum bekleniyor…" };
  const X = P.filter(p => openWork(p) || ui.state === "done"), geo = X.filter(p => C.geometry(p).length), no = X.length - geo.length;
  const tail = no ? ` ${no} parselin sınırı (KML) olmadığı için bu sırada yok.` : "";
  if (ui.sort === "near") return { rows: geo.map(p => ({ p, d: C.distanceToParcel(me, C.geometry(p), C.parcelHoles(p)) })).sort((a, b) => a.d - b.d), note: `Bitmemiş parseller, size uzaklığına göre.${tail}` };
  const items = geo.map(p => ({ p, at: C.navTarget(p, recOf(p)), d: C.distanceToParcel(me, C.geometry(p), C.parcelHoles(p)) })).sort((a, b) => a.d - b.d).slice(0, 60);
  const R = C.planRoute(me, items), sum = R.reduce((a, x) => a + x.leg, 0);
  return { rows: R.map((x, i) => ({ p: x.p, d: x.leg, n: i + 1 })), note: R.length ? `${R.length} durak, kuş uçuşu toplam ${C.fmtDist(sum)}. Mesafeler bir önceki duraktandır.${tail}` : `Rota için sınırı olan bitmemiş parsel yok.${tail}`, map: R.length > 0 };
}
function renderRows() {
  const box = $("#rows"); if (!box) return;
  const { rows, note, map } = listRows(), many = !ui.mah;
  box.innerHTML = (note ? `<p class="note">${esc(note)}${map ? ' <button class="link" data-act="routeMap">Haritada göster</button>' : ""}</p>` : "") + (rows.length ? rows.slice(0, ui.shown).map(({ p, d, n }) => {
    const r = recOf(p), st = C.stateOf(r), g = C.geometry(p).length, res = C.str(r?.report?.tespitSonucu);
    return `<a class="row" href="#/t/${encodeURIComponent(p.id)}">${n ? `<span class="stop">${n}</span>` : shape(p, st)}<span class="row-m"><b>${esc(label(p))}</b><span>${esc([many && p.mahalle, p.yuzolcumu && `${p.yuzolcumu} m²`, p.cinsi].filter(Boolean).join(" · "))}</span>${st !== "todo" && res ? `<span class="res">${esc(res)}</span>` : ""}</span><span class="row-r"><span class="st ${st}">${C.STATE_TEXT[st]}</span>${C.hasActiveContract(p) ? '<small class="cbadge">Sözleşmeli</small>' : ""}${C.isDue(r) ? "<small>Yılı doldu</small>" : ""}${d != null ? `<b>${C.fmtDist(d) || "0 m"}</b>` : !g ? "<small>KML yok</small>" : C.kmlNeedsReview(p) ? "<small>KML kontrol</small>" : ""}</span></a>`;
  }).join("") + (rows.length > ui.shown ? `<button class="wide" data-act="more">${rows.length - ui.shown} parsel daha</button>` : "") : `<p class="none">Bu seçime uyan parsel yok.</p>`);
}
async function choosePlace() {
  const g = new Map();
  for (const p of pkg.properties) { const k = JSON.stringify([p.ilce || "", p.mahalle || ""]); if (!g.has(k)) g.set(k, []); g.get(k).push(p); }
  const row = (v, t, P) => `<button value="${esc(v)}" class="pl"><b>${esc(t)}</b><span>${P.filter(p => C.stateOf(recOf(p)) === "done").length} / ${P.length}</span></button>`;
  let html = packs.length > 1 ? `<label>Liste<select id="pkSel">${packs.map(x => `<option value="${esc(x.id)}" ${x === pkg ? "selected" : ""}>${esc(x.name)} (${x.properties.length})</option>`).join("")}</select></label>` : "";
  html += `<div class="pls">${row("[]", "Bütün taşınmazlar", pkg.properties)}`;
  let last = null;
  for (const [k, P] of [...g].sort((a, b) => a[0].localeCompare(b[0], "tr"))) { const [i, m] = JSON.parse(k); if (i !== last) { html += row(JSON.stringify([i]), i || "İlçe yazılmamış", pkg.properties.filter(p => (p.ilce || "") === i)).replace('class="pl"', 'class="pl il"'); last = i; } html += row(k, m || "Mahalle yazılmamış", P); }
  const v = await ask({ title: "Nerede çalışıyorsunuz?", html: html + "</div>", buttons: [["", "Kapat"]], onOpen: (d, end) => {
    d.addEventListener("click", e => { const b = e.target.closest(".pl"); if (b) end(b.value); });
    $("#pkSel", d)?.addEventListener("change", e => end("pkg:" + e.target.value));
  } });
  if (!v) return;
  if (v.startsWith("pkg:")) await usePackage(v.slice(4));
  else { [ui.ilce = "", ui.mah = ""] = JSON.parse(v); pref("place-" + pkg.id, { ilce: ui.ilce, mah: ui.mah }); ui.shown = 60; picked.clear(); }
  mapFit = true; route();
}

/* ---------- Harita ---------- */
let map = null, layers = new Map(), labels = null, me = null, meRing = null, routeLine = null, tiles = null, mapFit = true, sel = null, bulk = false, draw = null, follow = false;
const picked = new Set();
const ll = q => [q[1], q[0]];
const TILE = {
  uydu: ["Uydu", "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", "© Esri"],
  yol: ["Yol haritası", "https://tile.openstreetmap.org/{z}/{x}/{y}.png", "© OpenStreetMap"],
  bos: ["Yalnız sınırlar", "", ""]
};
function setTiles(k) { tiles?.remove(); tiles = null; pref("tile", k); const [, u, a] = TILE[k]; if (u) tiles = L.tileLayer(u, { maxNativeZoom: k === "uydu" ? 18 : 19, maxZoom: 21, attribution: a }).addTo(map); $("#map").classList.toggle("sat", k === "uydu"); }
function showMap() {
  if (!map) {
    map = L.map("map", { zoomControl: false, maxZoom: 21, attributionControl: true }).setView([39.9, 41.27], 9);
    map.attributionControl.setPrefix(""); labels = L.layerGroup();
    map.createPane("draw").style.zIndex = 450;
    setTiles(TILE[pref("tile")] ? pref("tile") : "uydu");
    map.on("click", e => draw ? addCorner(e.latlng) : select(null)).on("zoomend", showLabels).on("dragstart", () => { follow = false; renderMapUi(); });
  }
  map.invalidateSize(); if (fitTo) { const [g, pad, maxZoom] = fitTo; fitTo = null; mapFit = false; map.fitBounds(L.latLngBounds(g.map(ll)), { padding: pad, maxZoom, animate: false }); }
  renderMap(); renderMapUi(); drawMe();
}
function layerStyle(p) {
  const r = recOf(p), st = C.stateOf(r), on = picked.has(p.id) || sel === p.id, no = bulk && blocked(p);
  return { color: on ? "#ffffff" : COLOR[st], weight: on ? 5 : 3, fillColor: picked.has(p.id) ? "#ffffff" : COLOR[st], fillOpacity: picked.has(p.id) ? .5 : st === "done" ? .4 : .18, dashArray: no || C.kmlNeedsReview(p) ? "6 6" : null, opacity: no ? .6 : 1, interactive: !draw };
}
function renderMap() {
  for (const l of layers.values()) l.remove(); layers.clear(); labels.clearLayers(); routeLine?.remove(); routeLine = null;
  const P = place().filter(p => C.geometry(p).length), fit = [];
  for (const p of P) {
    const g = C.geometry(p), hs = C.parcelHoles(p), ep = C.parcelParts(p), main = hs.length ? [g.map(ll), ...hs.map(x => x.map(ll))] : g.map(ll), shape = ep.length ? [main, ...ep.map(pt => pt.holes?.length ? [pt.geometry.map(ll), ...pt.holes.map(h => h.map(ll))] : pt.geometry.map(ll))] : main, l = L.polygon(shape, layerStyle(p)).addTo(map); fit.push(...g.map(ll)); for (const pt of ep) fit.push(...pt.geometry.map(ll));
    l.on("click", e => { if (draw) return; L.DomEvent.stopPropagation(e); bulk ? pick(p) : select(p.id); });
    layers.set(p.id, l);
    labels.addLayer(L.marker(ll(C.centroid(g)), { interactive: false, keyboard: false, icon: L.divIcon({ className: "plabel", html: `<span>${esc(p.ada || "—")}/${esc(p.parsel || "—")}</span>`, iconSize: [0, 0] }) }));
  }
  if (mapRoute) { const R = listRows().rows.filter(x => x.n), m = here(); if (R.length && m) { fit.length = 0; fit.push(ll(m), ...R.flatMap(x => C.geometry(x.p).map(ll))); routeLine = L.layerGroup([L.polyline([ll(m), ...R.map(x => ll(C.navTarget(x.p, recOf(x.p))))], { color: "#fff", weight: 4, dashArray: "2 9", interactive: false }), ...R.map(x => L.marker(ll(C.navTarget(x.p, recOf(x.p))), { interactive: false, icon: L.divIcon({ className: "rstop", html: x.n, iconSize: [28, 28] }) }))]).addTo(map); } }
  if (draw) drawDraft();
  if (mapFit && fit.length) { map.fitBounds(L.latLngBounds(fit), { padding: [40, 60], maxZoom: 18, animate: false }); mapFit = false; }
  showLabels();
}
let mapRoute = false;
const showLabels = () => { const on = map.getZoom() >= 16; on ? labels.addTo(map) : labels.remove(); };
const restyle = () => { for (const [id, l] of layers) l.setStyle(layerStyle(pkg.properties.find(p => p.id === id))); };
function drawMe() {
  if (!map) return;
  if (!gps) return;
  const at = [gps.lat, gps.lon];
  if (!me) { meRing = L.circle(at, { radius: gps.accuracy, color: "#0a84ff", weight: 1, fillOpacity: .12, interactive: false }).addTo(map); me = L.marker(at, { interactive: false, zIndexOffset: 900, icon: L.divIcon({ className: "me", iconSize: [22, 22] }) }).addTo(map); }
  else { me.setLatLng(at); meRing.setLatLng(at).setRadius(gps.accuracy); }
  if (follow) map.panTo(at);
  if (sel) renderCard();
}
function renderMapUi() {
  const none = pkg && !place().some(p => C.geometry(p).length);
  $("#mapTop").innerHTML = draw ? `<div class="mbar"><b>${esc(label(draw.p))} · işgal alanı</b><span>Köşelere sırayla dokunun.${draw.old.length > 2 ? " Beyaz kesik çizgi: geçen dönem." : ""}</span></div>` : bulk ? `<div class="mbar"><b>Toplu “Boş” kaydı</b><span>Boş olduğunu gördüğünüz parsellere dokunun. Kesik çizgililer seçilemez: eski işgal bilgisi var.</span></div>` : `<button class="place" data-act="place"><span>${esc(pkg?.name || "")}</span><b>${esc(pkg ? placeText() : "Liste eklenmedi")}</b></button>${none ? '<p class="mnote">Bu seçimde sınırı (KML) olan parsel yok. Dosyalar bölümünden KML ekleyin.</p>' : ""}${mapRoute ? '<button class="mchip" data-act="routeOff">Rotayı kapat</button>' : ""}`;
  $("#mapSide").innerHTML = `<button data-act="me" aria-pressed="${follow}" aria-label="Konumumu göster"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg></button><button data-act="tiles" aria-label="Harita görünümü"><svg viewBox="0 0 24 24"><path d="M12 4l9 5-9 5-9-5zM3 14l9 5 9-5"/></svg></button>${draw || bulk || !pkg ? "" : '<button data-act="bulk" aria-label="Toplu boş kaydı"><svg viewBox="0 0 24 24"><path d="M4 4h16v16H4zM8 12l3 3 5-6"/></svg></button>'}`;
  renderCard();
}
function select(id) { if (bulk || sel === id) return; sel = id; restyle(); renderCard(); }
function renderCard() {
  const c = $("#mapCard");
  if (draw) {
    const k = C.checkDrawing(draw.pts, C.geometry(draw.p), C.parcelHoles(draw.p));
    c.innerHTML = `<div class="card"><p class="big">${draw.pts.length < 3 ? `${draw.pts.length} köşe` : `${C.fmtArea(k.area)} m²${k.percent != null ? ` <small>parselin %${k.percent.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}</small>` : ""}`}</p><p class="${draw.pts.length > 2 && k.problem ? "bad" : "dim"}">${esc(k.problem || "Yaklaşık ölçümdür, kadastro ölçümü yerine geçmez.")}</p><div class="btns"><button data-act="drawUndo" ${draw.pts.length ? "" : "disabled"}>Geri al</button><button data-act="drawCancel">Vazgeç</button><button class="main" data-act="drawDone" ${k.problem ? "disabled" : ""}>Alanı kaydet</button></div></div>`;
    return;
  }
  if (bulk) { c.innerHTML = `<div class="card"><p class="big">${picked.size} parsel seçili</p><div class="btns"><button data-act="bulkOff">Vazgeç</button><button class="main" data-act="bulkSave" ${picked.size ? "" : "disabled"}>Boş olarak kaydet</button></div></div>`; return; }
  const p = sel && pkg?.properties.find(x => x.id === sel);
  if (!p) { c.innerHTML = ""; return; }
  const r = recOf(p), st = C.stateOf(r), d = here() ? C.distanceToParcel(here(), C.geometry(p), C.parcelHoles(p)) : null;
  c.innerHTML = `<div class="card"><div class="card-h"><p class="big">${esc(label(p))}</p><span class="st ${st}">${C.STATE_TEXT[st]}</span></div><p class="dim">${esc([p.mahalle, p.yuzolcumu && `${p.yuzolcumu} m²`, p.cinsi].filter(Boolean).join(" · "))}</p>${d != null ? `<p>${d === 0 ? "Parselin içindesiniz" : `Sınırına ${C.fmtDist(d)}`}</p>` : ""}<div class="btns"><a class="btn" target="_blank" rel="noopener" href="${C.navUrl(C.navTarget(p, r, here()), iOS)}">Yol tarifi</a><a class="btn main" href="#/t/${encodeURIComponent(p.id)}">${st === "todo" ? "Tespite başla" : "Tespiti aç"}</a></div></div>`;
}
/* toplu boş */
const bulkClosed = p => recOf(p)?.status === "completed" && !C.isDue(recOf(p));
const blocked = p => !bulkClosed(p) && (C.hasOccupant(p, recOf(p)) || C.hasActiveContract(p));
function pick(p) {
  if (bulkClosed(p)) return toast(`${label(p)} zaten tamamlanmış.`);
  if (blocked(p)) return toast(`${label(p)}: ${C.hasActiveContract(p) ? "süren sözleşme kaydı var" : "eski işgal bilgisi var"}, tek tek açıp tespit edin.`);
  picked.has(p.id) ? picked.delete(p.id) : picked.add(p.id);
  layers.get(p.id).setStyle(layerStyle(p)); renderCard();
}
async function saveBulk() {
  const P = pkg.properties.filter(p => picked.has(p.id) && !blocked(p) && !bulkClosed(p)), dr = P.filter(p => C.touched(recOf(p))).length;
  if (!P.length) return;
  if (!await confirmBox(`${P.length} parsel “Boş” kaydedilsin mi?`, `${P.slice(0, 12).map(label).join(", ")}${P.length > 12 ? ` ve ${P.length - 12} parsel daha` : ""}\n\nHepsi “Boş-kullanılmıyor” sonucuyla tamamlanacak.${dr ? ` ${dr} taslaktaki açıklama, not, fotoğraf ve imza korunur.` : ""}`, "Boş olarak kaydet")) return;
  const at = nowIso(), list = P.map(p => {
    const o = recOf(p), r = o && C.isDue(o) ? C.newRound(o) : structuredClone(o || C.newRecord(p));
    r.report = { ...r.report, tespitSonucu: ["Boş-kullanılmıyor"] }; r.status = "completed";
    Object.assign(r.saha, { updatedAt: at, completedAt: at, bulkAction: "Boş-kullanılmıyor", bulkActionAt: at, bulkSource: "map-selection", revisit: { required: false, reason: "" } });
    C.pushHistory(r, C.snapshot(r, "METS Saha · Toplu işlem"));
    return r;
  });
  await store(list);
  bulk = false; picked.clear(); restyle(); renderMapUi(); toast(`${P.length} parsel “Boş” olarak tamamlandı.`);
}
/* işgal çizimi */
function startDraw(p) { draw = { p, pts: C.drawing(cur.r), old: C.drawing(cur.r.rounds?.at(-1)) }; sel = null; bulk = false; mapRoute = false; mapFit = false; draw.back = p.id; fitTo = [C.geometry(p), [50, 130], 20]; swap("#/harita"); }
let fitTo = null; // harita görünür olunca yaklaşılacak parsel
let draft = null;
function drawDraft() {
  draft?.remove(); const g = draw.pts.map(ll);
  draft = L.layerGroup([g.length > 2 ? L.polygon(g, { pane: "draw", color: "#ff3b30", weight: 3, fillOpacity: .3, interactive: false }) : L.polyline(g, { pane: "draw", color: "#ff3b30", weight: 3, interactive: false }), ...(draw.old?.length > 2 ? [L.polygon(draw.old.map(ll), { pane: "draw", color: "#fff", weight: 2, dashArray: "5 6", fill: false, interactive: false })] : []), ...g.map(q => L.marker(q, { interactive: false, icon: L.divIcon({ className: "corner", iconSize: [16, 16] }) }))]).addTo(map);
}
function addCorner(q) {
  let pt = [q.lng, q.lat]; const g = C.geometry(draw.p);
  if (!C.inside(pt, g, C.parcelHoles(draw.p))) { // sınırın birkaç parmak dışına dokunulduysa sınıra oturt
    const n = C.nearestBorder(pt, g), px = map.latLngToLayerPoint(q).distanceTo(map.latLngToLayerPoint(ll(n.p)));
    if (px > 24) return toast("Parselin dışına dokundunuz."); pt = n.p;
  }
  draw.pts.push(pt); drawDraft(); renderCard();
}
async function endDraw(save) {
  const d = draw; draw = null; draft?.remove(); draft = null; mapFit = true;
  if (save) {
    const p = d.p, k = C.checkDrawing(d.pts, C.geometry(p), C.parcelHoles(p)), r = structuredClone(recOf(p) || C.newRecord(p)), at = nowIso();
    Object.assign(r.saha, { updatedAt: at, occupationGeometry: d.pts, occupationAreaM2: +k.area.toFixed(2), occupationPercent: +k.percent.toFixed(2), parcelKmlAreaM2: +k.total.toFixed(2), occupationMeasuredAt: at, occupationMethod: "map-draw-approx", occupationAreaSynced: true });
    r.report.kullanimAlani = k.area.toLocaleString("tr-TR", { maximumFractionDigits: 1, useGrouping: false });
    await store([r]); toast(`İşgal alanı ${C.fmtArea(k.area)} m² olarak kaydedildi.`);
  }
  swap(`#/t/${encodeURIComponent(d.back)}`);
}

/* ---------- Tespit ---------- */
let urls = [], saveT = null;
const locked = () => cur?.r.status === "completed";
function openRecord(p) { showIdFull = false;
  const r = structuredClone(recOf(p) || C.newRecord(p)); r.rounds ||= []; r.history ||= [];
  cur = { p, r, base: structuredClone(r), dirty: false, lastAdi: C.str(r.report.kullaniciAdi), lastPid: r.saha.personId || "", prevPerson: null };
  renderRecord();
}
const opt = (name, v, on) => `<button type="button" class="opt" data-act="opt" data-name="${name}" data-v="${esc(v)}" aria-pressed="${on}">${esc(v)}</button>`;
function contractBox(p) {
  const L2 = Array.isArray(p?.contracts) ? p.contracts : [];
  if (!L2.length) return "";
  const stTxt = c => { const k = C.contractState(c); return k === "expired" ? ["Süresi doldu", "bad"] : k === "nobit" ? ["Bitiş tarihi yok", "warn"] : ["Süren sözleşme", "good"]; };
  return `<div class="cbox"><b>Sözleşme / izin kayıtları (${L2.length})</b>${L2.map(c => { const [t, cls] = stTxt(c); const d = [C.dayText(c.start), C.dayText(c.end)].filter(Boolean).join(" – "); return `<div class="citem"><span><b>${esc(c.type || "Sözleşme")}</b>${c.holder ? ` · ${esc(c.holder)}` : ""}${c.no ? ` · No ${esc(c.no)}` : ""}</span><small class="${cls}">${esc(t)}${d ? ` · ${esc(d)}` : ""}</small></div>`; }).join("")}</div>`;
}
function renderRecord() {
  const { p, r } = cur, rep = r.report, L_ = locked(), st = C.stateOf(r), dis = L_ ? "disabled" : "";
  const f = (k, t, a = "") => `<label>${t}<input name="${k}" value="${esc(C.str(rep[k]))}" ${a} ${dis} autocomplete="off"></label>`;
  const s = r.saha, notes = s.fieldNoteTags || [], tasks = s.officeTasks || [], more = notes.length || tasks.length || s.fieldNote, dup = pkg.properties.filter(x => x !== p && x.ilce === p.ilce && x.mahalle === p.mahalle && x.ada === p.ada && x.parsel === p.parsel).length;
  $("#v-rec").innerHTML = `<header class="rec-top"><button class="back" data-act="back" aria-label="Geri"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><div><h1>${esc(label(p))}</h1><p>${esc([p.mahalle, p.ilce].filter(Boolean).join(", "))}</p></div><span id="recSt" class="st ${st}">${C.STATE_TEXT[st]}</span></header>
  ${L_ ? `<div class="lock"><b>Bu tespit tamamlandı</b><span>Tespit tarihi ${C.fmtDate(s.completedAt)}${s.correctedAt ? `, düzeltme ${C.fmtDate(s.correctedAt)}` : ""}.${C.isDue(r) ? " Üzerinden bir yıl geçti." : ""}</span><div class="btns"><button class="${C.isDue(r) ? "main" : ""}" data-act="round">Yeni dönem tespiti</button><button data-act="reopen">Yazım düzelt</button></div></div>` : ""}${roundBox(p, r)}
  <section class="sec"><p class="meta">${esc([p.yuzolcumu && `${p.yuzolcumu} m²`, p.cinsi, (p.tasinmazNo || p.zeminId) && `Taşınmaz no ${p.tasinmazNo || p.zeminId}`, C.shareOf(p, r) && `Hazine payı: ${C.shareOf(p, r)}`].filter(Boolean).join(" · "))}${dup ? `<br><b>Aynı ada/parselde ${dup + 1} kayıt var; taşınmaz numarasına bakın.</b>` : ""}</p>
    ${s.fieldNote || notes.length ? `<p class="memo"><b>Saha notu:</b> ${esc([...notes, s.fieldNote].filter(Boolean).join(" · "))}</p>` : ""}
    ${contractBox(p)}<div id="placeBox"></div></section>
  <fieldset class="sec" ${dis}><legend>Sonuç</legend><div class="opts two">${C.RESULTS.map(v => opt("tespitSonucu", v, C.str(rep.tespitSonucu) === v)).join("")}</div></fieldset>
  <fieldset class="sec" id="occ" ${dis}><legend>Kullanım</legend><div id="who"></div>
    <div class="opts">${C.USES.map(v => opt("kullanimAmaclari", v, C.str(rep.kullanimAmaclari) === v)).join("")}</div>
    ${f("kullaniciAdi", "Kullanıcı / fuzuli şagil", 'autocapitalize="words"')}
    <label>T.C. / Vergi no<div class="id-row"><input name="kullaniciKimlik" value="${esc(showIdFull || !C.str(rep.kullaniciKimlik) ? C.str(rep.kullaniciKimlik) : C.maskId(rep.kullaniciKimlik))}" ${showIdFull || !C.str(rep.kullaniciKimlik) ? "" : "readonly"} inputmode="numeric" maxlength="11" ${dis} autocomplete="off"><button type="button" class="id-eye" data-act="toggleId">${showIdFull ? "Gizle" : "Göster"}</button></div></label><p class="hint" id="idHint"></p>
    <div class="pair">${f("kullanimAlani", "Kullanım alanı (m²)", 'inputmode="decimal"')}<button type="button" data-act="draw" ${C.geometry(p).length ? "" : "disabled"}>Haritada çiz</button></div><p class="hint" id="areaHint"></p>
    <p class="lbl big-l">Ne zamandan beri?</p>${f("baslangicTarihi", "Kullanım başlangıcı", 'type="date"')}
    <p class="lbl">Bu tarihi nereden biliyoruz?</p><div class="opts">${C.BASES.map(v => opt("basis", v, s.startBasis === v)).join("")}</div>
    <div id="dating"></div>
    <p class="lbl">Kullanan ne diyor?</p><div class="opts">${Object.keys(C.CLAIMS).map(v => opt("claim", v, (s.claims || []).includes(v))).join("")}</div>
    <label>Kendi sözleriyle<textarea id="statement" rows="2" ${dis}>${esc(s.statement || "")}</textarea></label>
    <p class="lbl big-l">Gerçekten fuzuli şagil mi?</p>
    <p class="lbl">Sözleşme, izin veya tahsis var mı?</p><div class="opts">${C.YNU.map(v => opt("contract", v, s.rights?.contract === v)).join("")}</div>
    <p class="lbl">Taşınmazda payı var mı?</p><div class="opts">${C.YNU.map(v => opt("share", v, s.rights?.share === v)).join("")}</div><label>Hazine payı<input id="hazinePayi" value="${esc(C.shareOf(p, r))}" placeholder="Örn. Tam, 1/2, 300/1200" ${dis} autocomplete="off"></label><p class="hint" id="shareHint"></p>
    <p class="lbl">Üzerindeki yapı kimin?</p><div class="opts">${C.BUILDINGS.map(v => opt("building", v, s.rights?.building === v)).join("")}</div><p class="bad" id="rightsHint"></p>
    <label>Ecrimisil için bilgi (ürün, gelir, çevredeki kira)<textarea id="takdirBilgi" rows="2" ${dis}>${esc(s.takdirBilgi || "")}</textarea></label>
    <label>Adres / iletişim<textarea name="kullaniciAdres" rows="2" ${dis}>${esc(C.str(rep.kullaniciAdres))}</textarea></label></fieldset>
  <section class="sec"><h2>Fotoğraf</h2><div id="oldPhotos"></div><div id="photos" class="photos"></div>${L_ ? "" : `<label>Çekeceğiniz fotoğraf<select id="ptype">${C.PHOTO_TYPES.map(t => `<option ${t === (cur.ptype || "") ? "selected" : ""}>${t}</option>`).join("")}</select></label><div class="btns"><button type="button" class="main" data-act="camera">Fotoğraf çek</button><button type="button" data-act="gallery">Galeriden seç</button></div>`}</section>
  <section class="sec"><h2>Açıklama</h2><textarea name="aciklama" rows="4" aria-label="Açıklama" ${dis} placeholder="Sahada gördükleriniz">${esc(C.str(rep.aciklama))}</textarea></section>
  <fieldset class="sec" ${dis}><legend>İmza</legend><div class="opts two">${C.SIGN_STATES.map(v => opt("imzaDurumu", v, C.str(rep.imzaDurumu) === v)).join("")}</div><div id="signBox"></div></fieldset>
  <fieldset class="sec" ${dis}><label class="sw"><input type="checkbox" id="rev" ${s.revisit?.required ? "checked" : ""}><span>Tekrar gidilecek</span></label><div id="revWhy"></div></fieldset>
  <details class="sec" ${more ? "open" : ""}><summary>Saha notu ve büro işleri</summary><fieldset ${dis}><div class="opts">${C.NOTE_TAGS.map(v => opt("note", v, notes.includes(v))).join("")}</div><label>Bir sonraki gidiş için not<textarea id="fnote" rows="2">${esc(s.fieldNote || "")}</textarea></label><p class="lbl">Büroda yapılacaklar</p><div class="opts">${C.OFFICE_TASKS.map(v => opt("task", v, tasks.includes(v))).join("")}</div><button type="button" data-act="entry">${s.entryPoint ? "Giriş noktasını yenile" : "Bulunduğum yeri giriş noktası yap"}</button></fieldset></details>
  <div id="takip"></div>
  ${r.history.length ? `<details class="sec"><summary>Geçmiş (${r.history.length})</summary><ol class="hist">${[...r.history].reverse().map(h => `<li><b>${esc(C.str(h.report?.tespitSonucu) || "Sonuç yok")}</b><span>${esc([C.fmtDate(h.at), C.str(h.report?.kullaniciAdi), C.str(h.report?.kullanimAlani) && `${C.str(h.report.kullanimAlani)} m²`, h.source].filter(Boolean).join(" · "))}</span>${h.photos?.[0]?.startsWith?.("data:image/") ? `<img alt="Önceki fotoğraf" src="${esc(h.photos[0])}">` : ""}</li>`).join("")}</ol></details>` : ""}
  ${L_ ? "" : '<div class="act-bar"><span id="saved" role="status"></span><button class="main" data-act="complete">Tespiti tamamla</button></div>'}`;
  renderOcc(); renderPlace(); renderPhotos(); renderSign(); renderRevisit(); renderWho(); renderDating(); renderOldPhotos(); renderTakip();
  if (!L_ && C.touched(r)) $("#saved").textContent = `Kayıtlı · ${C.fmtDate(s.updatedAt)}`;
}
function renderOcc() {
  const ri = C.rightsIssues(cur.r, cur.p); $("#rightsHint").textContent = ri.length ? `Büroda incelenecek: ${ri.join(", ")}.` : "";
  const sh = C.parseShare(C.shareOf(cur.p, cur.r)), shEl = $("#shareHint"); if (shEl) { shEl.textContent = sh.warn || ""; shEl.className = `hint ${sh.ok ? "" : "bad"}`; }
  const dif = $("#diff"), ch = C.changes(cur.r); if (dif) dif.innerHTML = ch ? (ch.list.length ? `<b>Değişenler</b><ul>${ch.list.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : "<b>Geçen tespitle aynı.</b>") : "";
  const { p, r } = cur, res = C.str(r.report.tespitSonucu), o = C.OCCUPIED.includes(res), left = !o && res && C.occupantIn({ ...r.report, tespitSonucu: [] });
  $("#occ").hidden = !o && !left; $("#occ").classList.toggle("stale", !!left);
  const id = C.str(r.report.kullaniciKimlik), ok = C.validTckn(id) || C.validVkn(id), h = $("#idHint");
  h.textContent = !id ? "" : ok ? "Numara doğrulandı." : id.length >= 10 ? "Numara kurala uymuyor, rakamları kontrol edin." : ""; h.className = `hint ${ok ? "good" : "bad"}`;
  const a = C.parseNumber(r.report.kullanimAlani), d = r.saha.occupationAreaM2, t = C.parseNumber(p.yuzolcumu);
  $("#areaHint").textContent = [left && "Sonuç değişti: tamamlarken bu bilgilerin silinmesi size sorulacak.", d && `Çizilen alan ${C.fmtArea(d)} m² (parselin %${C.fmtArea(r.saha.occupationPercent)})`, a && t && `Yazılan alan tapu alanının %${C.fmtArea(a / t * 100)} kadarı`].filter(Boolean).join(" · ");
}
function renderPlace() {
  const box = $("#placeBox"); if (!box || !cur) return;
  const { p, r } = cur, g = C.geometry(p), s = r.saha.gps, m = freshGps() ? here() : null, at = m || (s ? [s.lon, s.lat] : null);
  let svg = "", text = "Bu parselin sınırı (KML) yok.", cls = "";
  if (g.length) {
    const hs = C.parcelHoles(p), k = Math.cos(g[0][1] * Math.PI / 180), T = q => [q[0] * k, -q[1]], near = at && C.distanceToParcel(at, g, hs) < Math.max(120, Math.sqrt(C.polygonArea(g, hs)) * 1.5), all = [...g, ...(near ? [at] : [])].map(T), x0 = Math.min(...all.map(q => q[0])), y0 = Math.min(...all.map(q => q[1])), w = Math.max(...all.map(q => q[0])) - x0, h = Math.max(...all.map(q => q[1])) - y0, z = Math.min(296 / (w || 1e-9), 136 / (h || 1e-9)), F = q => { const [x, y] = T(q); return `${((320 - w * z) / 2 + (x - x0) * z).toFixed(1)},${((160 - h * z) / 2 + (y - y0) * z).toFixed(1)}`; }, d = C.drawing(r);
    const pD = ring => `M${ring.map(q => F(q).replace(",", " ")).join("L")}Z`;
    const parcelShape = hs.length ? `<path fill-rule="evenodd" d="${[g, ...hs].map(pD).join(" ")}"/>` : `<polygon points="${g.map(F).join(" ")}"/>`;
    svg = `<svg class="plan" viewBox="0 0 320 160" role="img" aria-label="Parsel sınırı">${parcelShape}${d.length > 2 ? `<polygon class="o" points="${d.map(F).join(" ")}"/>` : ""}${near ? `<circle cx="${F(at).split(",")[0]}" cy="${F(at).split(",")[1]}" r="7"/>` : ""}</svg>`;
    if (m) { const q = C.distanceToParcel(m, g, hs); text = q === 0 ? "Parselin içindesiniz" : `Parsel sınırına ${C.fmtDist(q)}`; cls = q === 0 ? "good" : q > 100 ? "bad" : ""; } else text = gpsErr || "Parsel sınırı hazır.";
  }
  const acc = m ? ` · GPS ±${Math.round(gps.accuracy)} m` : "";
  box.innerHTML = `${svg}<p class="where ${cls}"><b>${esc(text)}</b>${acc}</p>${g.length && C.kmlNeedsReview(p) ? `<p class="bad">${esc(p.kml.message || "KML kontrol gerekli")} <button class="link" data-act="kmlOk">Sınır doğru</button></p>` : ""}<p class="dim">${s ? `Kayıtlı konum: ${s.lat.toFixed(6)}, ${s.lon.toFixed(6)} (±${Math.round(s.accuracy || 0)} m) · ${C.fmtDate(s.at)}` : "Konum henüz kaydedilmedi."}</p>
    <div class="btns">${locked() ? "" : `<button type="button" class="${s ? "" : "main"}" data-act="gps">${s ? "Konumu yenile" : "Konumu kaydet"}</button>`}${g.length ? `<a class="btn" target="_blank" rel="noopener" href="${C.navUrl(C.navTarget(p, r, at), iOS)}">Yol tarifi</a><button type="button" data-act="onMap">Haritada gör</button>` : '<button type="button" data-act="oneKml">KML ekle</button>'}</div>`;
}
function renderSign() {
  const { r } = cur, ch = r.signature && r.saha.signedText && r.saha.signedText !== C.signText(r);
  $("#signBox").innerHTML = `${r.signature?.startsWith("data:image/") ? `<img class="sig" alt="İmza" src="${esc(r.signature)}">` : ""}${ch ? '<p class="bad">İmzadan sonra bilgiler değişti. Gerekirse yeniden imza alın.</p>' : ""}${locked() ? "" : `<div class="btns"><button type="button" data-act="sign">${r.signature ? "Yeniden imza al" : "İmza al"}</button>${r.signature ? '<button type="button" data-act="signClear">İmzayı sil</button>' : ""}</div>`}`;
}
function renderRevisit() { const s = cur.r.saha.revisit; $("#revWhy").innerHTML = s?.required ? `<label>Neden<select id="revReason">${C.REVISIT_REASONS.map(t => `<option ${t === s.reason ? "selected" : ""}>${t}</option>`).join("")}</select></label>` : ""; }
async function renderPhotos() {
  const me = cur, list = cur.r.saha.photoMeta || [], box = $("#photos"), old = urls; urls = [];
  const cards = [];
  for (const m of list) {
    const x = m.id && await S.photo(m.id).catch(() => null), u = x ? URL.createObjectURL(new Blob([x.buf], { type: x.type })) : ""; if (u) urls.push(u);
    cards.push(`<figure>${u ? `<img src="${u}" alt="${esc(m.type)}" data-act="zoom">` : '<div class="lost">Fotoğraf okunamadı</div>'}<figcaption><b>${esc(m.type)}</b>${C.fmtDate(m.at)}${m.gps ? "" : "<br>konumsuz"}</figcaption>${locked() ? "" : `<button type="button" data-act="delPhoto" data-id="${esc(m.id)}" aria-label="Fotoğrafı sil">×</button>`}</figure>`);
  }
  if (cur !== me) return;
  box.innerHTML = cards.join(""); old.forEach(u => URL.revokeObjectURL(u));
}
/* otomatik kayıt */
const JOURNAL = "saha2-son";
function touch() { if (!cur || locked()) return; cur.r.saha.updatedAt = nowIso(); cur.dirty = true; $("#saved").textContent = "Kaydediliyor…"; const st = C.stateOf(cur.r), b = $("#recSt"); b.className = `st ${st}`; b.textContent = C.STATE_TEXT[st]; if (!saveT) saveT = setTimeout(flush, 400); }
async function flush(opt) {
  clearTimeout(saveT); saveT = null;
  const c = cur; if (!c || (!c.dirty && !opt)) return;
  c.dirty = false;
  try { await store([c.r], opt); if (!c.dirty) pref("son", null); if (cur === c && $("#saved")) $("#saved").textContent = `Kaydedildi · ${new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })}`; }
  catch (e) { c.dirty = true; if (cur === c && $("#saved")) $("#saved").textContent = "Kaydedilemedi"; throw e; }
}
async function leaveRecord() { try { await linkPerson(); await flush(); } catch {} [...urls, ...oldUrls].forEach(u => URL.revokeObjectURL(u)); urls = []; oldUrls = []; cur = null; $("#v-rec").innerHTML = ""; }
function onHide() { if (cur?.dirty) { const { rev, ...r } = cur.r; try { localStorage.setItem(JOURNAL, JSON.stringify({ pkg: pkg.id, r })); } catch {} flush().catch(() => {}); } }
/** Uygulama yazarken kapandıysa son yazılanları geri getirir. */
async function recover() {
  const j = pref("son"); if (!j?.r) return;
  if (packs.some(x => x.id === j.pkg)) { const old = (await S.records(j.pkg)).get(j.r.propertyId); if (old?.status !== "completed" && (j.r.saha?.updatedAt || "") > (old?.saha?.updatedAt || "")) { const ph = new Set((old?.saha?.photoMeta || []).map(m => m.id)); j.r.saha.photoMeta = (j.r.saha.photoMeta || []).filter(m => ph.has(m.id)); await S.saveRecords(j.pkg, [{ ...j.r, rev: old?.rev || 0 }]); } }
  pref("son", null);
}
async function completeRecord() {
  await linkPerson(); await flush(); const { p, r, base } = cur, photos = r.saha.photoMeta || [];
  if (r.saha.revisit?.required) return ask({ title: "Önce “Tekrar gidilecek” işaretini kaldırın", text: "Tekrar gidilecek parsel tamamlanmış sayılmaz. Bugünlük bu kadarsa geri dönün; yazdıklarınız kayıtlı." });
  if (!r.saha.gps && freshGps()) { const d = C.geometry(p).length ? C.distanceToParcel(here(), C.geometry(p), C.parcelHoles(p)) : 0; if (gps.accuracy <= C.GPS_COARSE && d <= C.farLimit(gps.accuracy)) r.saha.gps = { ...gps }; }
  const v = C.validate(p, r, photos.length, people);
  if (v.errors.length) return ask({ title: "Tamamlamak için eksikler var", html: `<ul class="errs">${v.errors.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` });
  const res = C.str(r.report.tespitSonucu), wipe = !C.OCCUPIED.includes(res) && (C.occupantIn({ ...r.report, tespitSonucu: [] }) || C.drawing(r).length);
  if (wipe && !await confirmBox("Kullanım bilgileri silinecek", `Sonuç “${res}”. Kayıtta kullanıcı veya kullanım bilgisi duruyor${C.str(r.report.kullaniciAdi) ? ` (${C.str(r.report.kullaniciAdi)})` : ""}. Tamamlanırsa silinir${C.occupantIn(base.report) ? ", önceki hali geçmişte kalır" : ""}.`, "Sil ve devam et", "danger")) return;
  if (v.warnings.length && !await ask({ title: "Böyle tamamlansın mı?", html: `<ul>${v.warnings.map(x => `<li>${esc(x)}</li>`).join("")}</ul>`, buttons: [["", "Geri dön"], ["1", "Tamamla", "main"]] })) return;
  if (wipe) { if (C.occupantIn(base.report)) C.pushHistory(r, { ...C.snapshot(base, "Silinmeden önceki bilgi"), at: base.saha.updatedAt || nowIso() }); C.clearOccupant(r); }
  const at = nowIso(), score = Math.max(0, 100 - v.warnings.length * 6), fix = !!(r.saha.reopenedAt && r.saha.completedAt); // düzeltme tespit tarihini değiştirmez
  Object.assign(r.saha, { updatedAt: at, ...(fix ? { correctedAt: at } : { completedAt: at }), evidence: { score, label: v.warnings.length ? "Kontrol" : "Hazır", missing: [], warn: v.warnings }, completionCheck: { score, label: v.warnings.length ? "Kontrol gerekli" : "Sahada tamam", critical: [], warn: v.warnings, at } });
  const snap = C.snapshot(r); snap.photos = (await Promise.all(photos.slice(0, 1).map(m => thumb(m.id)))).filter(Boolean); C.pushHistory(r, snap);
  r.status = "completed";
  try { await flush({}); } catch (e) { r.status = "draft"; return; }
  toast(`${label(p)} tamamlandı.`); history.length > 1 ? history.back() : go("#/liste");
}
async function reopen() {
  if (!await confirmBox("Yazım düzeltmesi mi?", `Yalnız yanlış yazılanı düzeltmek içindir; tespit tarihi (${C.fmtDate(cur.r.saha.completedAt, false)}) değişmez.\n\nParsele yeniden gittiyseniz geri dönüp “Yeni dönem tespiti”ni seçin.`, "Düzeltmeye aç")) return;
  const r = cur.r; C.pushHistory(r, C.snapshot(r)); r.status = "draft"; r.saha.reopenedAt = r.saha.updatedAt = nowIso();
  await flush({}); cur.base = structuredClone(r); cur.prevPerson = null; renderRecord();
}
/* fotoğraf */
async function toJpeg(src, max, q) {
  const u = URL.createObjectURL(src), im = new Image();
  try { im.src = u; await im.decode(); const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement("canvas"); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); const b = await new Promise(ok => c.toBlob(ok, "image/jpeg", q)); c.width = c.height = 0; if (!b) throw Error("Fotoğraf işlenemedi"); return b; }
  finally { URL.revokeObjectURL(u); }
}
const dataUrl = b => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = () => no(f.error); f.readAsDataURL(b); });
async function thumb(id) { try { const x = await S.photo(id); return x ? await dataUrl(await toJpeg(new Blob([x.buf], { type: x.type }), 480, .6)) : ""; } catch { return ""; } }
async function addPhotos(files, fromCamera, ref = null) {
  const c = cur; if (!c || locked() || !files.length) return;
  const type = ref?.type || c.ptype || C.PHOTO_TYPES[0], g = C.geometry(c.p); let pos = null;
  if (fromCamera) { if (!freshGps() && pref("gps")) await needGps(6000).catch(() => {}); pos = freshGps() && { lat: gps.lat, lon: gps.lon, accuracy: gps.accuracy, at: gps.at }; }
  if (pos && g.length) { const d = C.distanceToParcel([pos.lon, pos.lat], g, C.parcelHoles(c.p)); if (d > Math.max(80, pos.accuracy + 50) && !await confirmBox("Yanlış parselde olabilirsiniz", `Bulunduğunuz yer bu parsele ${C.fmtDist(d)} uzakta. Fotoğraf yine de eklensin mi?`, "Yine de ekle")) return; }
  let n = 0, bad = 0;
  for (const f of files) {
    if ((c.r.saha.photoMeta || []).length >= C.MAX_PHOTOS) { toast(`Bir parsele en çok ${C.MAX_PHOTOS} fotoğraf eklenir.`); break; }
    let b; try { b = await toJpeg(f, 1600, .75); } catch { bad++; continue; }
    const buf = await b.arrayBuffer();
    const m = { id: uuid(), type, at: nowIso(), gps: pos || null, heading: null, quality: null, source: fromCamera ? "kamera" : "galeri", ...(ref ? { refId: ref.id } : {}) };
    c.r.saha.photoMeta = [...(c.r.saha.photoMeta || []), m]; c.r.saha.updatedAt = nowIso();
    const pending = c.dirty;
    c.dirty = false;
    try { await store([c.r], { add: [{ id: m.id, buf, type: "image/jpeg" }] }); n++; }
    catch {
      c.r.saha.photoMeta = c.r.saha.photoMeta.filter(x => x !== m);
      if (pending) { c.dirty = true; if (!saveT) saveT = setTimeout(flush, 400); }
      toast("Fotoğraf KAYDEDİLEMEDİ.");
      break;
    }
  }
  if (cur === c) { renderPhotos(); renderPlace(); renderOldPhotos(); }
  if (n) toast(`${n} fotoğraf kaydedildi${fromCamera && !pos ? " (güncel konum olmadığı için konumsuz)" : ""}.`); else if (bad) toast("Dosya fotoğraf olarak okunamadı.");
}
async function removePhoto(id) {
  if (!await confirmBox("Fotoğraf silinsin mi?", "Bu işlem geri alınamaz.", "Sil", "danger")) return;
  const c = cur, r = c.r, old = r.saha.photoMeta; r.saha.photoMeta = old.filter(m => m.id !== id); r.saha.updatedAt = nowIso();
  const pending = c.dirty;
  c.dirty = false;
  try { await store([r], { remove: [id] }); }
  catch {
    r.saha.photoMeta = old;
    if (pending) { c.dirty = true; if (!saveT) saveT = setTimeout(flush, 400); }
  }
  renderPhotos();
}
/* imza */
async function signature() {
  let used = false, cv;
  const v = await ask({ title: "İmza", text: C.str(cur.r.report.kullaniciAdi), html: '<canvas id="pad" width="1000" height="560" aria-label="İmza alanı"></canvas>', buttons: [["", "Vazgeç"], ["1", "İmzayı kaydet", "main"]], onOpen: d => {
    cv = $("#pad", d); const x = cv.getContext("2d"); x.lineWidth = 7; x.lineCap = x.lineJoin = "round"; x.strokeStyle = "#0b1f4b"; let on = null;
    const pt = e => { const b = cv.getBoundingClientRect(); return [(e.clientX - b.left) * cv.width / b.width, (e.clientY - b.top) * cv.height / b.height]; };
    cv.onpointerdown = e => { e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch {} on = pt(e); };
    cv.onpointermove = e => { if (!on) return; e.preventDefault(); const q = pt(e); x.beginPath(); x.moveTo(...on); x.lineTo(...q); x.stroke(); on = q; used = true; };
    cv.onpointerup = cv.onpointercancel = () => { on = null; };
    cv.addEventListener("touchmove", e => e.preventDefault(), { passive: false });
  } });
  if (!v || !cur || locked()) return; if (!used) return toast("İmza atılmadı.");
  const r = cur.r; r.signature = cv.toDataURL("image/png"); if (!C.str(r.report.imzaDurumu)) r.report.imzaDurumu = "İmzalandı"; r.saha.signedAt = nowIso(); r.saha.signedText = C.signText(r); touch();
  $$('[data-name="imzaDurumu"]').forEach(b => b.setAttribute("aria-pressed", b.dataset.v === C.str(r.report.imzaDurumu))); renderSign();
}

/* ---------- dönem, kişi, tarih bulguları ---------- */
const mask = v => v ? `${"•".repeat(Math.max(0, v.length - 4))}${v.slice(-4)}` : "";
function roundBox(p, r) {
  const o = C.previous(r); if (!o || (locked() && !r.rounds.length)) return "";
  const rep = o.report, again = !locked() && r.saha.roundAt;
  return `<section class="sec prev"><h2>${again ? "Yeni dönem tespiti" : "Geçen seferden farkı"}</h2><p>${C.dayText(o.day)}: <b>${esc(C.str(rep.tespitSonucu))}</b>${esc([C.str(rep.kullaniciAdi), C.str(rep.kullanimAmaclari), o.area && `${C.fmtArea(o.area)} m²`].filter(Boolean).map(x => ` · ${x}`).join(""))}</p><div id="diff"></div>${again ? `<div class="btns">${C.str(r.report.tespitSonucu) ? "" : '<button class="main" data-act="same">Durum aynı, bilgileri getir</button>'}<button data-act="roundUndo">Vazgeç</button></div><p class="dim">Konum, fotoğraf ve imza bu dönem için yeniden alınır.</p>` : ""}</section>`;
}
async function startRound() {
  if (!await confirmBox("Yeni dönem tespiti başlasın mı?", `${C.dayText(C.tespitDay(cur.r))} tarihli tespit fotoğrafı, konumu ve imzasıyla aynen saklanır. Yeni tespit boş delillerle başlar.${C.isDue(cur.r) ? "" : "\n\nSon tespitin üzerinden henüz bir yıl geçmedi."}`, "Başlat")) return;
  cur.r = C.newRound(cur.r); cur.base = structuredClone(cur.r); cur.prevPerson = null; await flush({}); renderRecord(); scrollTo(0, 0);
}
async function cancelRound() {
  const r = cur.r, old = r.rounds.at(-1), drop = C.photoIds({ saha: r.saha }).filter(id => !C.photoIds({ saha: {}, rounds: r.rounds }).includes(id));
  if (!await confirmBox("Yeni dönemden vazgeçilsin mi?", `Bu dönemde yazdıklarınız${drop.length ? ` ve ${drop.length} fotoğraf` : ""} silinir, ${C.dayText(C.tespitDay(old))} tarihli tespit geri gelir.`, "Vazgeç ve eskiye dön", "danger", "Devam et")) return;
  const { id, ...o } = old; cur.r = { ...r, ...structuredClone(o), rounds: r.rounds.slice(0, -1) }; cur.r.saha.updatedAt = nowIso(); cur.dirty = false; await store([cur.r], { remove: drop }); cur.base = structuredClone(cur.r); renderRecord();
}
function sameAsBefore() { C.carryOver(cur.r); cur.prevPerson = null; touch(); renderRecord(); toast("Geçen dönemin bilgileri getirildi. Değişeni düzeltin; konum ve fotoğrafı yenileyin.", 5000); }
/* tarih bulguları */
const wayback = p => { const c = C.centroid(C.geometry(p)), z = Math.max(15, Math.min(19, Math.round(19.2 - Math.log2(Math.sqrt(C.polygonArea(C.geometry(p))) / 60)))); return `https://livingatlas.arcgis.com/wayback/#mapCenter=${c[0].toFixed(5)}%2C${c[1].toFixed(5)}%2C${z}&mode=explore`; };
const earth = p => { const c = C.centroid(C.geometry(p)); return `https://earth.google.com/web/@${c[1].toFixed(6)},${c[0].toFixed(6)},0a,${Math.round(Math.max(300, Math.sqrt(C.polygonArea(C.geometry(p))) * 4))}d,35y,0h,0t,0r`; };
function renderDating() {
  const box = $("#dating"); if (!box || !cur) return; const { r, p } = cur, all = C.datingOf(r).filter(d => d.src !== "Bu tespit"), b = C.bracket(C.datingOf(r)), start = C.str(r.report.baslangicTarihi), far = start && start < C.addYears(C.dayKey(), -5), T = { var: "var", yok: "yok", belirsiz: "seçilemiyor" };
  box.innerHTML = `${all.length ? `<ol class="line">${all.map(d => `<li class="${d.state}"><b>${C.dayText(d.date)}</b> ${T[d.state]} <span>${esc([d.src, d.note].filter(Boolean).join(" · "))}${d.photoId ? " · görüntülü" : ""}</span>${d.id && !locked() ? `<button type="button" data-act="delDate" data-id="${esc(d.id)}" aria-label="Bulguyu sil">×</button>` : ""}</li>`).join("")}</ol>` : ""}${b && b.findings > 1 ? `<p class="find"><b>${esc(C.bracketText(b))}.</b></p>` : ""}${far ? '<p class="dim">Ecrimisil tespit tarihinden geriye en çok 5 yıl için istenir.</p>' : ""}${locked() ? "" : `<div class="btns">${C.geometry(p).length ? '<button type="button" data-act="past">Geçmişe bak</button>' : ""}<button type="button" data-act="addDate">Bulgu ekle</button></div>`}`;
}
async function openPast() {
  const v = await ask({ title: "Parselin geçmiş görüntüleri", html: `<p>Eski görüntülere bakın: işgal <b>en son hangi tarihte yok</b>, <b>ilk hangi tarihte var</b>?</p><div class="btns"><a class="btn main" target="_blank" rel="noopener" href="${esc(wayback(cur.p))}">Uydu arşivi (2014'ten beri)</a><a class="btn" target="_blank" rel="noopener" href="${esc(earth(cur.p))}">Google Earth</a></div><p class="dim">Arşivde listedeki tarih yayın tarihidir. <b>Çekim tarihi</b> için haritada parsele dokunun, buraya onu yazın. Google Earth'te saat simgesinden eski tarihe geçilir.</p><p class="dim">İnternet gerekir. Esri veya Google'a yalnız parselin konumu gider, kişi bilgisi gitmez.</p>`, buttons: [["", "Kapat"], ["add", "Gördüğümü ekle", "main"]] });
  if (v) addDating("Uydu görüntüsü");
}
async function addDating(src = "") {
  const c = cur, O = a => a.map(x => `<option ${x === src ? "selected" : ""}>${x}</option>`).join("");
  const v = await ask({ title: "O tarihte işgal var mıydı?", html: `<label>Tarih<input type="date" id="dd" max="${C.dayKey()}"></label><label>Kaynak<select id="ds">${O(C.DATE_SOURCES)}</select></label><label>İşgal<select id="dt"><option value="yok">Yok (boş görünüyor)</option><option value="var">Var</option><option value="belirsiz">Seçilemiyor</option></select></label><label>Ne görülüyor?<input id="dn" placeholder="Örn. kuzeyde çit, tek katlı yapı"></label><label>Ekran görüntüsü veya belge fotoğrafı<input type="file" id="df" accept="image/*"></label><p class="bad" id="de"></p>`, buttons: [["", "Vazgeç"], ["1", "Ekle", "main"]], onOpen: d => { const ok = $(".main", d), f = () => { const x = $("#dd", d).value; ok.disabled = !x || x > C.dayKey(); $("#de", d).textContent = x > C.dayKey() ? "İleri tarih olamaz." : ""; }; d.oninput = f; f(); } });
  const d = $("#dlg"); d.oninput = null; if (!v || cur !== c || locked()) return;
  const e = { id: uuid(), date: $("#dd", d).value, src: $("#ds", d).value, state: $("#dt", d).value, note: $("#dn", d).value.trim(), at: nowIso() }, f = $("#df", d).files[0], add = [];
  if (f) { try { e.photoId = uuid(); add.push({ id: e.photoId, buf: await (await toJpeg(f, 1600, .8)).arrayBuffer(), type: "image/jpeg" }); } catch { return toast("Görüntü okunamadı; bulgu eklenmedi."); } }
  const old = c.r.saha.dating; c.r.saha.dating = [...(old || []), e]; c.r.saha.updatedAt = nowIso();
  const pending = c.dirty;
  c.dirty = false;
  try { await store([c.r], { add }); }
  catch {
    c.r.saha.dating = old;
    if (pending) { c.dirty = true; if (!saveT) saveT = setTimeout(flush, 400); }
  }
  renderDating();
}
async function delDating(id) {
  const c = cur, r = c.r, old = r.saha.dating, x = old.find(d => d.id === id);
  if (!await confirmBox("Bulgu silinsin mi?", `${C.dayText(x.date)} · ${x.src}`, "Sil", "danger")) return;
  r.saha.dating = old.filter(d => d !== x); r.saha.updatedAt = nowIso();
  const pending = c.dirty;
  c.dirty = false;
  try { await store([r], { remove: x.photoId && !C.photoIds(r).includes(x.photoId) ? [x.photoId] : [] }); }
  catch {
    r.saha.dating = old;
    if (pending) { c.dirty = true; if (!saveT) saveT = setTimeout(flush, 400); }
  }
  renderDating();
}
/* kişi kartları */
const trKey = v => C.upper(v).replace(/\s+/g, " ");
const cardsOf = id => everyRec().filter(e => e.r.saha?.personId === id && C.occupantIn(e.r.report));
const savePeople = () => S.kvSet("people", people);
function renderWho() {
  const b = $("#who"); if (!b || !cur) return; const idc = cur.r.saha.idCheck; if (!locked() && idc) { b.innerHTML = `<div class="cbox"><b class="bad">T.C. no önceki kişiye (${esc(idc)}) ait olabilir</b><div class="btns"><button type="button" class="main" data-act="idCheckOther">Başka biri</button><button type="button" data-act="idCheckSame">Aynı kişi, yazım düzeltmesi</button></div></div>`; return; } if (locked()) { b.innerHTML = cur.r.saha.personId && people.some(x => x.id === cur.r.saha.personId) ? `<button type="button" class="link" data-act="person" data-id="${esc(cur.r.saha.personId)}">Kişi kartı</button>` : ""; return; }
  const x = people.find(q => q.id === cur.r.saha.personId), n = x ? cardsOf(x.id).filter(e => e.r.propertyId !== cur.r.propertyId).length : 0, q = trKey(C.str(cur.r.report.kullaniciAdi)), sug = !x && q.length > 1 ? people.filter(y => !y.unknown && trKey(y.name).includes(q)).slice(0, 3) : [];
  b.innerHTML = x ? `<p class="pcard"><b>${esc(x.name)}</b>${x.desc ? ` ${esc(x.desc)}` : ""}${n ? ` · ${n} parselde daha` : ""} <button type="button" class="link" data-act="person" data-id="${esc(x.id)}">Kartı aç</button></p>` : `<div class="btns">${people.length ? '<button type="button" data-act="pickWho">Kayıtlı kişiden seç</button>' : ""}<button type="button" data-act="unkWho">Adını vermedi</button></div>${sug.length ? `<p class="lbl">Bu kişi mi?</p><div class="opts">${sug.map(y => `<button type="button" class="opt" data-act="sugWho" data-id="${esc(y.id)}">${esc(y.name)}${y.kimlik ? ` ${mask(y.kimlik)}` : ""}</button>`).join("")}</div>` : ""}`;
}
function applyPerson(x) {
  if (!x || locked()) return;
  const r = cur.r;
  r.saha.personId = x.id; r.saha.personDesc = x.desc || "";
  r.report.kullaniciAdi = x.name;
  r.report.kullaniciKimlik = String(x.kimlik || "").includes("*") ? "" : (x.kimlik || "");
  r.report.kullaniciAdres = x.adres || "";
  for (const k of ["kullaniciAdi", "kullaniciAdres"]) $(`#v-rec [name=${k}]`).value = r.report[k];
  const kid = $("#v-rec [name=kullaniciKimlik]");
  if (kid) {
    const raw = C.str(r.report.kullaniciKimlik);
    kid.value = showIdFull || !raw ? raw : C.maskId(raw);
    kid.readOnly = !showIdFull && !!raw;
  }
  delete r.saha.idCheck; delete r.saha.idCheckPid; cur.prevPerson = null; cur.lastAdi = C.str(r.report.kullaniciAdi); cur.lastPid = r.saha.personId || "";
  touch(); renderWho(); renderOcc(); renderSign();
}
async function pickPerson() {
  const n = id => cardsOf(id).length, L2 = [...people].sort((a, b) => (b.used || "").localeCompare(a.used || ""));
  const v = await ask({ title: "Kim kullanıyor?", html: `<input id="pq" type="search" placeholder="Ad ara"><div class="pls">${L2.map(x => `<button class="pl" value="${esc(x.id)}" data-k="${esc(trKey(`${x.name} ${x.desc || ""}`))}"><b>${esc(x.name)}${x.desc ? `<br><small>${esc(x.desc)}</small>` : ""}</b><span>${n(x.id)} parsel</span></button>`).join("")}</div>`, buttons: [["", "Kapat"]], onOpen: (d, end) => { $(".pls", d).onclick = e => { const b = e.target.closest(".pl"); if (b) end(b.value); }; $("#pq", d).oninput = e => $$(".pl", d).forEach(b => { b.hidden = !b.dataset.k.includes(trKey(e.target.value)); }); } });
  const x = people.find(q => q.id === v); if (x) { applyPerson(x); x.used = nowIso(); savePeople(); }
}
async function unknownPerson() {
  const no = Math.max(0, ...people.map(x => x.no || 0)) + 1, v = await ask({ title: `Kimliği belirsiz kişi (Ş-${no})`, text: "Sonradan tanıyabileceğiniz bir tarif yazın. Kimliği öğrenince karttan bir kez düzeltirsiniz, bütün parsellerine işlenir.", html: '<label>Tarif<input id="ud" placeholder="Örn. mavi traktör, muhtarın komşusu"></label>', buttons: [["", "Vazgeç"], ["1", "Kaydet", "main"]] });
  if (!v || !cur) return; const x = { id: uuid(), no, unknown: true, name: `Kimliği belirsiz (Ş-${no})`, desc: $("#ud").value.trim(), kimlik: "", adres: "", at: nowIso(), used: nowIso() }; people.push(x); await savePeople();
  cur.r.saha.officeTasks = [...new Set([...(cur.r.saha.officeTasks || []), "TCKN araştır"])]; $('.opt[data-name="task"][data-v="TCKN araştır"]')?.setAttribute("aria-pressed", true); applyPerson(x);
}
/** Elle yazılan kişiyi karta bağlar: yalnız kimlik no aynıysa var olan kart kullanılır, ad benzerliği yetmez. */
async function linkPerson() {
  if (!cur || locked() || cur.r.saha.idCheck) return; const { r } = cur, rep = r.report, name = C.str(rep.kullaniciAdi); if (!name || !C.OCCUPIED.includes(C.str(rep.tespitSonucu))) return;
  const no = C.str(rep.kullaniciKimlik), ok = C.validTckn(no) || C.validVkn(no); let x = people.find(q => q.id === r.saha.personId);
  if (!x) { const hit = ok ? people.find(q => q.kimlik === no) : null; if (hit && C.placeName(hit.name) !== C.placeName(name)) return; x = hit; if (!x) { x = { id: uuid(), name, kimlik: no, adres: C.str(rep.kullaniciAdres), desc: "", at: nowIso() }; people.push(x); } r.saha.personId = x.id; cur.lastAdi = name; cur.lastPid = x.id; touch(); }
  else if (!x.unknown) { if (!x.kimlik && no) x.kimlik = no; if (!x.adres && C.str(rep.kullaniciAdres)) x.adres = C.str(rep.kullaniciAdres); }
  x.used = nowIso(); await savePeople();
}
async function personCard(id) {
  const x = people.find(q => q.id === id), L2 = cardsOf(id); if (!x) return; if (cur) await flush().catch(() => {});
  const area = L2.reduce((a, e) => a + (C.parseNumber(e.r.report.kullanimAlani) || 0), 0);
  const v = await ask({ title: x.name, html: `<p>${L2.length} parsel${area ? `, toplam ${C.fmtArea(area)} m²` : ""}: ${esc(L2.map(e => `${e.p.mahalle || ""} ${label(e.p)}`).join(", "))}</p><label>Ad soyad<input id="pn" value="${esc(x.unknown ? "" : x.name)}" placeholder="${esc(x.name)}"></label><label>T.C. / Vergi no<input id="pk" inputmode="numeric" maxlength="11" value="${esc(x.kimlik || "")}"></label><label>Adres / iletişim<textarea id="pa" rows="2">${esc(x.adres || "")}</textarea></label><label>Tarif<input id="pd" value="${esc(x.desc || "")}"></label>`, buttons: [["save", "Kaydet", "main"], ["word", "Word dosyası"], ...(x.prev ? [["undo", "Son değişikliği geri al"]] : []), ["", "Kapat"]] });
  if (v === "word") return outWord(id); if (!v) return;
  const d = $("#dlg"), next = v === "undo" ? x.prev : { name: $("#pn", d).value.trim() || x.name, kimlik: $("#pk", d).value.trim(), adres: $("#pa", d).value.trim(), desc: $("#pd", d).value.trim() };
  const prev = { name: x.name, kimlik: x.kimlik, adres: x.adres, desc: x.desc }, change = ["name", "kimlik", "adres"].filter(k => (prev[k] || "") !== (next[k] || ""));
  if (next.kimlik && !C.validTckn(next.kimlik) && !C.validVkn(next.kimlik) && !await confirmBox("Numara doğrulanamadı", "T.C./Vergi no kurala uymuyor. Yine de kaydedilsin mi?", "Kaydet")) return;
  if (change.length && L2.length && !await confirmBox(`${L2.length} parsele işlensin mi?`, `${L2.map(e => `${e.p.mahalle || ""} ${label(e.p)}${e.r.status === "completed" ? " (tamamlanmış)" : ""}`).join("\n")}\n\nEski hali her parselin geçmişinde kalır.`, "Hepsine işle")) return;
  if (change.length) {
    const by = new Map(); for (const e of L2) { const r = structuredClone(e.r); if (r.status === "completed") C.pushHistory(r, { ...C.snapshot(r, "Kimlik güncellemesi öncesi"), at: r.saha.completedAt }); r.report.kullaniciAdi = next.name; r.report.kullaniciKimlik = next.kimlik || ""; r.report.kullaniciAdres = next.adres || ""; r.saha.updatedAt = nowIso(); if (r.status === "completed") r.saha.correctedAt = r.saha.updatedAt; if (next.kimlik) r.saha.officeTasks = (r.saha.officeTasks || []).filter(t => t !== "TCKN araştır"); if (r.status === "completed") C.pushHistory(r, { ...C.snapshot(r, "Kimlik güncellemesi"), at: r.saha.completedAt }); (by.get(e.pack.id) || by.set(e.pack.id, []).get(e.pack.id)).push(r); }
    for (const [pk, a] of by) await store(a, undefined, pk);
  }
  Object.assign(x, next, { unknown: /^Kimliği belirsiz/.test(next.name), prev: change.length && v !== "undo" ? prev : v === "undo" ? null : x.prev, at: nowIso() }); await savePeople();
  toast(change.length ? `${L2.length} parsele işlendi.` : "Kart kaydedildi."); if (cur) openRecord(cur.p); if (view === "work") renderWork();
}
/* aynı yerden çek */
const COMPASS = ["kuzey", "kuzeydoğu", "doğu", "güneydoğu", "güney", "güneybatı", "batı", "kuzeybatı"];
const wayTo = g => { const m = here(); if (!m || !g) return ""; const t = [g.lon, g.lat], d = C.distance(m, t); return d < 8 ? "tam buradasınız" : `${C.fmtDist(d)} ${COMPASS[Math.round(((Math.atan2((t[0] - m[0]) * Math.cos(m[1] * Math.PI / 180), t[1] - m[1]) * 180 / Math.PI + 360) % 360) / 45) % 8]}`; };
async function renderOldPhotos() {
  const c = cur, b = $("#oldPhotos"); if (!b || !c) return; const o = c.r.rounds.at(-1); if (!o || locked() || !o.saha.photoMeta?.length) { b.innerHTML = ""; return; }
  const out = []; for (const m of o.saha.photoMeta) { const x = await S.photo(m.id).catch(() => null); if (!x) continue; const u = URL.createObjectURL(new Blob([x.buf], { type: x.type })), done = (c.r.saha.photoMeta || []).some(q => q.refId === m.id); oldUrls.push(u); out.push(`<figure><img src="${u}" alt="Geçen dönem: ${esc(m.type)}"><figcaption><b>${esc(m.type)}</b><span data-way="${esc(m.id)}">${esc(wayTo(m.gps))}</span></figcaption><button type="button" class="re" data-act="rephoto" data-id="${esc(m.id)}">${done ? "Çekildi" : "Aynı yerden"}</button></figure>`); }
  if (cur === c) b.innerHTML = `<p class="lbl">Geçen dönemin fotoğrafları. Aynı yerden yeniden çekin:</p><div class="photos old">${out.join("")}</div><p class="lbl">Bu dönem</p>`;
}
let oldUrls = [];
const renderWays = () => { for (const e of $$("[data-way]")) { const m = cur?.r.rounds.at(-1)?.saha.photoMeta.find(x => x.id === e.dataset.way); if (m) e.textContent = wayTo(m.gps); } };
async function rephoto(id) {
  const c = cur, m = c.r.rounds.at(-1).saha.photoMeta.find(x => x.id === id), x = await S.photo(id), u = URL.createObjectURL(new Blob([x.buf], { type: x.type })); await flush().catch(() => {});
  let st; try { st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } } }); } catch { URL.revokeObjectURL(u); c.ref = m; toast("Canlı kamera açılamadı; normal kamera açılıyor.", 4000); $("#camFile").click(); return; }
  const o = document.createElement("div"); o.id = "cam"; o.innerHTML = `<video autoplay muted playsinline></video><img src="${u}" alt=""><p>${esc(m.type)}${m.gps ? ` · ${esc(wayTo(m.gps))}` : ""}</p><div><label>Eski fotoğraf<input type="range" min="0" max="100" value="45"></label><div class="btns"><button type="button" id="camX">Vazgeç</button><button type="button" class="main" id="camOk">Çek</button></div></div>`; document.body.append(o);
  const v = $("video", o), im = $("img", o); v.srcObject = st; v.play().catch(() => {}); im.style.opacity = .45; $("input", o).oninput = e => { im.style.opacity = e.target.value / 100; };
  const end = () => { st.getTracks().forEach(t => t.stop()); o.remove(); URL.revokeObjectURL(u); }; addEventListener("hashchange", end, { once: true });
  $("#camX", o).onclick = end; $("#camOk", o).onclick = async () => { if (!v.videoWidth) return; const k = document.createElement("canvas"); k.width = v.videoWidth; k.height = v.videoHeight; k.getContext("2d").drawImage(v, 0, 0); const b = await new Promise(r => k.toBlob(r, "image/jpeg", .9)); end(); if (cur === c) await addPhotos([b], true, m); };
}
/* ---------- süreler ---------- */
const dueOf = r => [r, ...(r.rounds || [])].map(x => { const d = C.deadline(x); return d && { ...d, rd: x === r ? "" : x.id, x }; }).filter(Boolean);
const leftText = d => { const n = C.daysLeft(d); return n < 0 ? `${-n} gün geçti` : n === 0 ? "bugün son gün" : `${n} gün kaldı`; };
function renderTakip() {
  const b = $("#takip"); if (!b || !cur) return; const L2 = cur.r.status === "completed" ? dueOf(cur.r) : [], occ = cur.r.status === "completed" && C.OCCUPIED.includes(C.str(cur.r.report.tespitSonucu)), pr = C.period(cur.r);
  b.innerHTML = occ ? `<section class="sec"><h2>Süreler</h2>${pr ? `<p>Ecrimisil dönemi: <b>${C.dayText(pr.start)} – ${C.dayText(pr.end)}</b>${pr.cut ? " (5 yılla sınırlandı)" : ""}</p>` : ""}${L2.map(d => dueRow(d, cur.p, cur.r, pkg.id, false)).join("") || "<p>Takip kapatıldı.</p>"}<div class="btns">${L2.length ? "" : `<button data-act="takip" data-pk="${esc(pkg.id)}" data-id="${esc(cur.r.propertyId)}" data-rd="">Takibi yeniden aç</button>`}<button data-act="wordRec">Word tutanak taslağı</button></div></section>` : cur.r.status === "completed" ? '<section class="sec"><button class="wide" data-act="wordRec">Word tutanak taslağı</button></section>' : "";
}
const dueRow = (d, p, r, pk, name = true) => { const n = C.daysLeft(d.due); return `<button class="due ${!d.wait && n < 0 ? "late" : !d.wait && n <= 3 ? "soon" : ""}" data-act="takip" data-pk="${esc(pk)}" data-id="${esc(r.propertyId)}" data-rd="${esc(d.rd)}"><span>${name ? `<b>${esc([p.mahalle, label(p)].filter(Boolean).join(" "))}</b>` : ""}${d.step}${d.rd ? " (önceki dönem)" : ""}<small>${d.rule}</small></span><span><b>${C.dayText(d.due)}</b>${leftText(d.due)}</span></button>`; };
async function editTakip(pk, id, rd) {
  const r = structuredClone(cur && cur.r.propertyId === id && pk === pkg.id ? cur.r : recsBy.get(pk).get(id)), x = rd ? r.rounds.find(q => q.id === rd) : r, t = x.saha.takip || {}, p = packs.find(q => q.id === pk).properties.find(q => q.id === id), f = (k, n) => `<label>${n}<input type="date" id="t-${k}" value="${esc(t[k] || "")}" max="${C.dayKey()}"></label>`;
  const v = await ask({ title: `${label(p)} süre takibi`, html: `<p>Tespit: <b>${C.dayText(C.tespitDay(x))}</b>, takdir için son gün <b>${C.dayText(C.addDays(C.tespitDay(x), 15))}</b></p>${f("takdir", "Ecrimisil takdir tarihi")}${f("teblig", "İhbarnamenin tebliğ tarihi")}<p class="dim">Süreler Hazine Taşınmazlarının İdaresi Hakkında Yönetmelik 85, 86 ve 87. maddelerine göredir. Son gün tatile rastlarsa ne olacağını program hesaplamaz.</p><p class="bad" id="te"></p>`, buttons: [["save", "Kaydet", "main"], [t.kapali ? "open" : "close", t.kapali ? "Takibi aç" : "Takibi kapat"], ["", "Vazgeç"]], onOpen: d => { const g = () => { const a = $("#t-takdir", d).value, b = $("#t-teblig", d).value, day = C.tespitDay(x), e = a && a < day ? "Takdir tespitten önce olamaz." : b && !a ? "Önce takdir tarihini yazın." : b && b < a ? "Tebliğ takdirden önce olamaz." : ""; $("#te", d).textContent = e; $('button[value="save"]', d).disabled = !!e; }; d.oninput = g; g(); } });
  const d = $("#dlg"); d.oninput = null; if (!v) return;
  x.saha.takip = v === "save" ? { takdir: $("#t-takdir", d).value, teblig: $("#t-teblig", d).value, kapali: false } : { ...t, kapali: v === "close" };
  await store([r], undefined, pk); if (cur && cur.r.propertyId === id) { cur.r = structuredClone(r); renderTakip(); } if (view === "work") renderWork();
}
async function outIcs() {
  const L2 = everyRec().flatMap(e => dueOf(e.r).filter(d => C.daysLeft(d.due) >= 0).map(d => ({ ...d, ...e }))), f = s => s.replace(/[\\;,]/g, "\\$&"), day = d => d.replace(/-/g, ""); if (!L2.length) return toast("Takvime eklenecek süre yok.");
  const t = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//METS Saha 2//TR", ...L2.flatMap(d => ["BEGIN:VEVENT", `UID:${day(d.due)}-${(d.r.propertyId + d.rd).replace(/[^\w]/g, "")}@mets-saha-2`, `DTSTAMP:${nowIso().replace(/[-:]|\.\d+/g, "")}`, `DTSTART;VALUE=DATE:${day(d.due)}`, `DTEND;VALUE=DATE:${day(C.addDays(d.due, 1))}`, `SUMMARY:${f(`${d.step}: ${d.p.mahalle || ""} ${label(d.p)}`)}`, "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Son gün yaklaşıyor", "TRIGGER:-P2D", "END:VALARM", "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");
  await deliver(`Saha_Sureler_${stamp()}.ics`, new Blob([t], { type: "text/calendar" }), `${L2.length} son gün. Takvime kişi adı yazılmaz, yalnız ada/parsel. `);
}
/* ---------- İşler ---------- */
const placed = () => { const ids = new Set(place().map(p => p.id)); return everyRec().filter(e => e.pack === pkg && ids.has(e.p.id)); };
function renderWork() {
  const v = $("#v-work"); if (!pkg) { v.innerHTML = '<header class="files-h"><h1>İşler</h1></header><p class="none">Önce taşınmaz listesi ekleyin.</p>'; return; }
  const all = everyRec(), due = all.flatMap(e => dueOf(e.r).map(d => ({ ...d, ...e }))).sort((a, b) => !!a.wait - !!b.wait || (a.due < b.due ? -1 : 1)), hot = due.filter(d => !d.wait), gaps = placed().filter(e => C.fieldGaps(e.p, e.r).length).length;
  const office = all.map(e => ({ ...e, t: [...(e.r.saha.officeTasks || []), ...(e.r.status === "completed" && C.rightsIssues(e.r, e.p).length ? [`Büroda incele: ${C.rightsIssues(e.r, e.p).join(", ")}`] : [])] })).filter(e => e.t.length), g = new Map(); for (const e of office) for (const t of e.t) (g.get(t) || g.set(t, []).get(t)).push(e);
  const folk = people.map(x => ({ x, L: cardsOf(x.id) })).filter(q => q.L.length).sort((a, b) => b.L.length - a.L.length || a.x.name.localeCompare(b.x.name, "tr"));
  const rec = e => `<button class="link" data-act="openRec" data-pk="${esc(e.pack.id)}" data-id="${esc(e.p.id)}">${esc([e.p.mahalle, label(e.p)].filter(Boolean).join(" "))}</button>`;
  v.innerHTML = `<header class="files-h"><h1>İşler</h1></header>
  <section class="sec"><h2>Köyden çıkarken</h2><p>${esc(placeText())}: ${gaps ? `${gaps} parselde yalnız yerinde tamamlanabilecek eksik var.` : "yerinde tamamlanacak eksik görünmüyor."}</p><button class="main wide" data-act="leave">Köyden çıkıyorum</button><button class="wide" data-act="placeWord">Bu mahallenin Word dosyası</button></section>
  <section class="sec"><h2>Süreler</h2>${due.length ? `${due.slice(0, 40).map(d => dueRow(d, d.p, d.r, d.pack.id)).join("")}${due.length > 40 ? `<p class="dim">ve ${due.length - 40} kayıt daha</p>` : ""}<button class="link" data-act="ics">iPhone takvimine aktar</button>` : "<p>Takip edilen süre yok. İşgalli bir tespit tamamlanınca 15 günlük takdir süresi burada başlar.</p>"}</section>
  <section class="sec"><h2>Büroda yapılacaklar</h2>${g.size ? [...g].map(([t, L2]) => `<details><summary>${esc(t)} (${L2.length})</summary><p>${L2.map(rec).join("")}</p></details>`).join("") : "<p>Bekleyen büro işi yok.</p>"}</section>
  <section class="sec"><h2>Kullananlar</h2>${folk.length ? folk.map(({ x, L: L2 }) => `<button class="due" data-act="person" data-id="${esc(x.id)}"><span><b>${esc(x.name)}</b>${esc(x.desc || mask(x.kimlik) || "Kimlik no yok")}</span><span><b>${L2.length} parsel</b></span></button>`).join("") : "<p>Tespitlerde yazdığınız kişiler burada toplanır.</p>"}</section>`;
}
async function leaveVillage() {
  if (!freshGps()) await needGps(4000).catch(() => {}); const m = here(), P = place(), L2 = placed().map(e => ({ ...e, g: C.fieldGaps(e.p, e.r), d: m && C.geometry(e.p).length ? C.distanceToParcel(m, C.geometry(e.p), C.parcelHoles(e.p)) : null })).filter(e => e.g.length).sort((a, b) => b.g[0][0] - a.g[0][0]), top = L2.slice(0, 5).sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9)), todo = P.filter(p => C.stateOf(recOf(p)) === "todo").length, due = P.filter(p => C.isDue(recOf(p))).length;
  await ask({ title: L2.length ? "Çıkmadan önce" : "Çıkabilirsiniz", html: `<p class="dim">${esc(placeText())}</p>${L2.length ? `<div class="pls">${top.map(e => `<button class="pl" data-act="openRec" data-pk="${esc(e.pack.id)}" data-id="${esc(e.p.id)}"><b>${esc(label(e.p))}<br><small class="bad">${esc(e.g.slice(0, 3).map(x => x[1]).join(", "))}</small></b><span>${e.d === 0 ? "burada" : C.fmtDist(e.d ?? NaN)}</span></button>`).join("")}</div>${L2.length > 5 ? `<p>ve ${L2.length - 5} parselde daha eksik var.</p>` : ""}` : '<p class="good"><b>Başladığınız tespitlerde yerinde tamamlanacak eksik yok.</b></p>'}${todo ? `<p>${todo} parsele hiç bakılmadı.</p>` : ""}${due ? `<p>${due} parselin son tespiti bir yılı geçti.</p>` : ""}<p class="dim">T.C. no, adres ve tarih dayanağı gibi eksikler büroda tamamlanabilir.</p>`, buttons: [["", "Kapat"]] });
}
/* ---------- Word tutanak taslağı ---------- */
async function sketch(p, r) {
  const g = C.geometry(p); if (!g.length) return null; const W = 1200, H = 800, cv = document.createElement("canvas"); cv.width = W; cv.height = H; const x = cv.getContext("2d"), k = Math.cos(g[0][1] * Math.PI / 180), ph = (r.saha.photoMeta || []).filter(m => m.gps), T = q => [q[0] * k, -q[1]], near = ph.filter(m => C.distanceToParcel([m.gps.lon, m.gps.lat], g, C.parcelHoles(p)) < 150), all = [...g, ...near.map(m => [m.gps.lon, m.gps.lat])].map(T), x0 = Math.min(...all.map(q => q[0])), y0 = Math.min(...all.map(q => q[1])), w = Math.max(...all.map(q => q[0])) - x0, h = Math.max(...all.map(q => q[1])) - y0, z = Math.min((W - 160) / (w || 1e-9), (H - 190) / (h || 1e-9)), F = q => { const [a, b] = T(q); return [(W - w * z) / 2 + (a - x0) * z, (H - 50 - h * z) / 2 + (b - y0) * z]; };
  const poly = (pts, fill, line, lw, holes = []) => {
    x.beginPath();
    for (const ring of [pts, ...holes]) { ring.forEach((q, i) => x[i ? "lineTo" : "moveTo"](...F(q))); x.closePath(); }
    x.fillStyle = fill;
    x.fill(holes.length ? "evenodd" : "nonzero");
    x.strokeStyle = line; x.lineWidth = lw; x.stroke();
  };
  x.fillStyle = "#fff"; x.fillRect(0, 0, W, H); poly(g, "#f4efd9", "#12303b", 5, C.parcelHoles(p)); const o = C.drawing(r); if (o.length > 2) poly(o, "#f3b8b3", "#b3261e", 4);
  x.textAlign = "center"; x.textBaseline = "middle"; near.forEach(m => { const q = F([m.gps.lon, m.gps.lat]); x.beginPath(); x.arc(...q, 17, 0, 7); x.fillStyle = "#0b5cab"; x.fill(); x.fillStyle = "#fff"; x.font = "bold 21px sans-serif"; x.fillText(r.saha.photoMeta.indexOf(m) + 1, ...q); });
  const m1 = z / k / (C.distance([g[0][0], g[0][1]], [g[0][0] + .001, g[0][1]]) / .001) * k, nice = [5, 10, 20, 50, 100, 200, 500, 1000].filter(n => n * m1 < 320).at(-1) || 5; x.strokeStyle = x.fillStyle = "#12303b"; x.lineWidth = 4; x.beginPath(); x.moveTo(60, H - 40); x.lineTo(60 + nice * m1, H - 40); x.stroke(); x.font = "24px sans-serif"; x.textAlign = "left"; x.fillText(`${nice} m (yaklaşık)`, 70 + nice * m1, H - 40); x.textAlign = "center"; x.fillText("K", W - 60, 34); x.beginPath(); x.moveTo(W - 60, 50); x.lineTo(W - 74, 92); x.lineTo(W - 46, 92); x.fill();
  const b = await new Promise(ok => cv.toBlob(ok, "image/png")); return { data: new Uint8Array(await b.arrayBuffer()), ext: "png", w: W, h: H, maxH: 9 };
}
async function docImage(id, caption) { const x = await readPhoto({ id }); if (!x) return null; const b = await toJpeg(x, 1000, .72), u = URL.createObjectURL(b), im = new Image(); im.src = u; await im.decode(); const o = { data: new Uint8Array(await b.arrayBuffer()), ext: "jpg", w: im.naturalWidth, h: im.naturalHeight, maxH: 8.5, caption }; URL.revokeObjectURL(u); return o; }
async function buildDoc(items, person, opts = {}) {
  const EMPTY = "(BOŞ – TAMAMLANACAK)", V = v => C.str(v) ? C.str(v) : { t: EMPTY, color: "B3261E", b: true }, B = [], at = new Date();
  const validShare = (p, r) => { const v = C.shareOf(p, r), sh = C.parseShare(v); return sh.ok && !sh.empty ? v : ""; };
  B.push({ p: "TASLAK", b: true, center: true, color: "B3261E" }, { p: person ? "FUZULİ ŞAGİL DOSYASI" : "TAŞINMAZ TESPİT BİLGİLERİ", b: true, center: true, size: 15 }, { p: "Saha kayıtlarından hazırlanmıştır. Resmî Taşınmaz Tespit Tutanağı (Ek-8) formu yerine geçmez; bilgiler kontrol edilip forma aktarılmalıdır.", center: true, size: 9 });
  if (person) {
    B.push({ labels: true, widths: [1, 2.4], table: [["Adı soyadı / unvanı", V(person.unknown ? "" : person.name)], ["T.C. / Vergi no", V(person.kimlik)], ["Adres / iletişim", V(person.adres)], ...(person.desc ? [["Tarif", person.desc]] : [])] });
    const tot = items.reduce((a, e) => a + (C.parseNumber(e.r.report.kullanimAlani) || 0), 0);
    B.push({ h: "Kullandığı taşınmazlar", level: 2 }, { head: true, widths: [1.5, 1, 1.1, 1.1, 1.2, 1.9], table: [["Mahalle", "Ada/Parsel", "Yüzölçümü (m²)", "Kullanılan (m²)", "Amaç", "Ecrimisil dönemi"], ...items.map(({ p, r }) => { const d = C.period(r); return [p.mahalle, label(p), p.yuzolcumu, V(r.report.kullanimAlani), V(r.report.kullanimAmaclari), d ? `${C.dayText(d.start)} – ${C.dayText(d.end)}${d.cut ? " (5 yıl sınırı)" : ""}` : { t: "Başlangıç veya tespit tarihi yok", color: "B3261E" }]; }), ["Toplam", "", "", { t: C.fmtArea(tot), b: true }, "", ""]] });
  } else if (opts.place) {
    B.push({ p: `${opts.place}${opts.part ? ` · Bölüm ${opts.part[0]}/${opts.part[1]}` : ""} · ${items.length} tamamlanmış tespit${opts.drafts ? ` (${opts.drafts} taslak bu dosyaya girmedi)` : ""}.`, center: true, size: 10 });
    B.push({ h: "Özet tablo", level: 2 }, { head: true, widths: [1.05, 1.1, 1.35, .95, .85, 1.45, .9], table: [["Ada/Parsel", "Sonuç", "Kullanan", "Kullanılan (m²)", "Hazine payı", "Ecrimisil dönemi", "Son gün"], ...items.map(({ p, r }) => { const pr = C.period(r), dl = C.deadline(r), occ = C.OCCUPIED.includes(C.str(r.report.tespitSonucu)); return [label(p), C.str(r.report.tespitSonucu) || "—", occ ? C.str(r.report.kullaniciAdi) || "—" : "—", occ ? C.str(r.report.kullanimAlani) || "—" : "—", V(validShare(p, r)), occ && pr ? `${C.dayText(pr.start)} – ${C.dayText(pr.end)}` : "—", dl ? C.dayText(dl.due) : "—"]; })] });
  }
  for (const [n, { p, r }] of items.entries()) {
    const s = r.saha, rep = r.report, occ = C.OCCUPIED.includes(C.str(rep.tespitSonucu)), q = s.rights || {}, b = C.bracket(C.datingOf(r)), o = C.previous(r), c = C.changes(r), pr = C.period(r), v = C.validate(p, r, (s.photoMeta || []).length, people);
    B.push({ h: `${[p.mahalle, p.ilce].filter(Boolean).join(", ")} – ${p.ada || "—"} ada ${p.parsel || "—"} parsel`, level: 1, breakBefore: !!person || !!opts.place || n > 0 });
    if (r.status !== "completed") B.push({ p: "Bu tespit henüz tamamlanmadı (taslak kayıt).", b: true, color: "B3261E" });
    B.push({ labels: true, widths: [1, 2.4], table: [["Taşınmaz", [p.il, p.ilce, p.mahalle].filter(Boolean).join(" / ")], ["Yüzölçümü / cinsi", [p.yuzolcumu && `${p.yuzolcumu} m²`, p.cinsi].filter(Boolean).join(" · ")], ["Taşınmaz no", p.tasinmazNo || p.zeminId || "—"], ["Hazine payı", V(validShare(p, r))], ["Tespit tarihi", s.completedAt ? C.fmtDate(s.completedAt) : V("")], ["Tespit sonucu", V(rep.tespitSonucu)],
      ...(occ ? [["İşgalci", V(rep.kullaniciAdi)], ...(person ? [] : [["T.C. / Vergi no", V(rep.kullaniciKimlik)], ["Adres / iletişim", V(rep.kullaniciAdres)]]), ["Kullanım amacı", V(rep.kullanimAmaclari)], ["İşgale konu alan (m²)", C.str(rep.kullanimAlani) ? `${C.str(rep.kullanimAlani)}${s.occupationAreaM2 ? ` (telefonda çizilen yaklaşık alan ${C.fmtArea(s.occupationAreaM2)} m²)` : ""}` : V("")], ["İşgal başlangıcı", C.dayText(C.str(rep.baslangicTarihi)) || V("")], ["Tarihin dayanağı", V(s.startBasis)], ...(b && b.findings > 1 ? [["Bulgulara göre", C.bracketText(b)]] : []), ...(pr ? [["Ecrimisil dönemi", `${C.dayText(pr.start)} – ${C.dayText(pr.end)}${pr.cut ? " (Yönetmelik 85/1: en çok 5 yıl)" : ""}`]] : []), ["Kullananın beyanı", [...(s.claims || []), s.statement].filter(Boolean).join(". ") || "—"], ["Sözleşme / izin / tahsis", V(q.contract)], ["Payı var mı", V(q.share)], ["Üzerindeki yapı", V(q.building)], ["Takdirde yararlanılacak bilgi", V(s.takdirBilgi)]] : []),
      ["Açıklama", C.str(rep.aciklama) || "—"], ["İmza durumu", V(rep.imzaDurumu)], ["Konum", s.gps ? `${s.gps.lat.toFixed(6)}, ${s.gps.lon.toFixed(6)} (±${Math.round(s.gps.accuracy || 0)} m)` : "—"]] });
    const ri = C.rightsIssues(r, p); if (ri.length) B.push({ p: `İHBARNAMEDEN ÖNCE İNCELENMELİ: ${ri.join(", ")}.`, b: true, color: "B3261E" });
    if (o && c) B.push({ p: `Önceki tespit ${C.dayText(o.day)}: ${c.list.length ? c.list.join("; ") : "değişiklik yok"}.` });
    const bad = [...v.errors, ...v.warnings]; if (bad.length) B.push({ p: `Kontrol edilecekler: ${bad.join("; ")}.`, color: "80520A", size: 10 });
    const D = C.datingOf(r).filter(d => d.src !== "Bu tespit"); if (occ && D.length) B.push({ h: "Tarih bulguları", level: 2 }, { head: true, widths: [1, .8, 1.5, 2.5], table: [["Tarih", "İşgal", "Kaynak", "Not"], ...D.map(d => [C.dayText(d.date), { var: "Var", yok: "Yok", belirsiz: "Seçilemiyor" }[d.state], d.src, d.note || ""])] });
    const k = await sketch(p, r); if (k) B.push({ h: "Kroki", level: 2 }, { cols: 1, images: [{ ...k, caption: "Yaklaşıktır, kadastro ölçümü yerine geçmez. Kırmızı: kullanılan alan. Mavi numaralar: fotoğrafların çekildiği yer." }] });
    const im = []; if (opts.withPhotos !== false) { for (const [i, m] of (s.photoMeta || []).entries()) { const w = r.rounds?.at(-1)?.saha.photoMeta?.find(y => y.id === m.refId); if (w) im.push(await docImage(w.id, `ÖNCE · ${w.type} · ${C.fmtDate(w.at)}`)); im.push(await docImage(m.id, `${w ? "SONRA" : i + 1} · ${m.type} · ${C.fmtDate(m.at)}${m.gps ? ` · ${m.gps.lat.toFixed(5)}, ${m.gps.lon.toFixed(5)}` : " · konumsuz"}`)); }
    for (const d of s.dating || []) if (d.photoId) im.push(await docImage(d.photoId, `${d.src} · ${C.dayText(d.date)} · işgal ${d.state}`)); }
    if (im.filter(Boolean).length) B.push({ h: "Fotoğraflar", level: 2 }, { cols: 2, images: im.filter(Boolean) });
    if (r.signature?.startsWith("data:image/png")) B.push({ h: "Kullananın telefonda attığı imza", level: 2 }, { cols: 2, images: [{ data: new Uint8Array(await unData(r.signature).arrayBuffer()), ext: "png", w: 1000, h: 560, maxH: 3.5, caption: `${s.signedAt ? C.fmtDate(s.signedAt) : ""} · güvenli elektronik imza değildir${s.signedText && s.signedText !== C.signText(r) ? " · İMZADAN SONRA BİLGİLER DEĞİŞTİ" : ""}` }] });
  }
  return new Blob([writeDocx(B, `METS Saha 2 taslağı · ${C.fmtDate(at.toISOString())}`)], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}
async function outWord(id) { const x = people.find(q => q.id === id), L2 = cardsOf(id).sort((a, b) => byNo(a.p, b.p)); if (!L2.length) return toast("Bu kişiye bağlı tespit yok."); const b = await busy("Word dosyası hazırlanıyor…", () => buildDoc(L2, x)); await deliver(`Dosya_${safe(x.name)}_${stamp()}.docx`, b, `${L2.length} parsel. Taslaktır; kırmızı yerleri tamamlayın. `); }
async function outPlaceWord() {
  const L2 = placed(), done = L2.filter(e => e.r.status === "completed").sort((a, b) => byNo(a.p, b.p)), drafts = L2.length - done.length;
  if (!done.length) return ask({ title: "Tamamlanmış tespit yok", text: `${placeText()}: tamamlanmış tespit bulunamadı.${drafts ? ` ${drafts} taslak kayıt var; tamamlanınca bu dosyaya girer.` : ""}` });
  const v = await ask({ title: "Bu mahallenin Word dosyası", text: `${placeText()}
${done.length} tamamlanmış tespit${drafts ? `, ${drafts} taslak (dosyaya girmez)` : ""}.${done.length > 20 ? `
20 parselden fazla olduğu için ${Math.ceil(done.length / 20)} parçaya bölünecek.` : ""}`, buttons: [["pic", "Fotoğraflı", "main"], ["nopic", "Fotoğrafsız"], ["", "Vazgeç"]] });
  if (!v) return;
  const parts = Math.ceil(done.length / 20);
  for (let i = 0; i < parts; i++) {
    const chunk = done.slice(i * 20, (i + 1) * 20);
    const b = await busy(parts > 1 ? `Word dosyası hazırlanıyor (${i + 1}/${parts})…` : "Word dosyası hazırlanıyor…", () => buildDoc(chunk, null, { place: placeText(), drafts, withPhotos: v === "pic", part: parts > 1 ? [i + 1, parts] : null }));
    const nm = `Mahalle_${safe(ui.mah || ui.ilce || pkg.name)}_${stamp()}${parts > 1 ? `_bolum${i + 1}` : ""}.docx`;
    const sent = await deliver(nm, b, `${chunk.length} tamamlanmış tespit${drafts ? ` · ${drafts} taslak hariç` : ""}. Taslaktır; kırmızı yerleri tamamlayın. `);
    if (!sent) break;
  }
}
async function outWordRecord() { await flush().catch(() => {}); const { p, r } = cur, b = await busy("Word dosyası hazırlanıyor…", () => buildDoc([{ p, r }])); await deliver(`Tespit_${safe(`${p.mahalle || ""}_${p.ada || 0}_${p.parsel}`)}_${stamp()}.docx`, b, "Taslaktır; kırmızı yerleri tamamlayın. "); }

/* ---------- Dosyalar ---------- */
async function renderFiles() {
  const all = [...recs.values()], un = all.filter(C.isUnexported).length, um = all.filter(C.isUnsent).length, other = everyRec().filter(e => e.pack !== pkg && C.isUnexported(e.r)).length, t = all.filter(C.touched).length, b = await S.kvGet("backupAt").catch(() => ""), keep = await navigator.storage?.persisted?.().catch(() => null), last = everyRec().map(e => e.r).reduce((a, r) => (r.saha?.updatedAt || "") > a ? r.saha.updatedAt : a, ""), kmlNo = pkg ? pkg.properties.filter(p => !C.geometry(p).length) : [];
  const est = await navigator.storage?.estimate?.().catch(() => null), kr = pkg ? pkg.properties.filter(C.kmlNeedsReview) : [];
  $("#v-files").innerHTML = `<header class="files-h"><h1>Dosyalar <span class="ver-badge">v${esc(C.VERSION)}</span></h1><button type="button" class="sun-btn" data-act="toggleSun" aria-pressed="${document.body.classList.contains("sun")}">Güneş modu</button></header>
  <section class="sec"><h2>Telefona ekle</h2><p>METS saha paketi, Excel taşınmaz listesi, KML veya yedek. Türünü program anlar.</p><button class="main wide" data-act="add">Dosya ekle</button><button class="wide" data-act="batch">Toplu yükle (ZIP / çoklu)</button><button class="wide" data-act="addContracts">Sözleşme listesi ekle (.xlsx)</button><button class="link" data-act="template">Boş Excel şablonunu indir</button></section>
  ${pkg ? `<section class="sec"><h2>Sonuçları al</h2><p class="${un ? "bad" : "good"}">${un ? `${un} tespit fotoğraflarıyla birlikte henüz dışarı alınmadı.` : t ? "Bütün tespitler aktarıldı." : "Bu listede henüz tespit yok."}${pkg.kind === "mets" && um && um !== un ? ` ${um} tespit METS dosyasına girmedi.` : ""}</p>${other ? `<p class="bad">Diğer listelerde ${other} aktarılmamış tespit var.</p>` : ""}<div class="stack">${pkg.kind === "mets" ? `<button data-act="outMets" ${t || C.kmlUpdates(pkg).length ? "" : "disabled"}><b>METS sonuç dosyası</b><span>Masaüstü METS'e yüklemek için</span></button>` : ""}<button data-act="outXlsx"><b>Excel listesi</b><span>Fotoğrafsız liste; “aktarıldı” sayılmaz</span></button><button data-act="outZip" ${t ? "" : "disabled"}><b>Excel ve fotoğraflar</b><span>ZIP içinde, parsel adlarıyla</span></button></div></section>
  <section class="sec"><h2>Yedek</h2><p class="${t && (!b || last > b) ? "bad" : ""}">${b ? `Son yedek: ${C.fmtDate(b)}${last > b ? ". Sonrasında yeni kayıt var." : ""}` : t ? "Henüz yedek alınmadı." : "Kayıt oluşunca buradan yedekleyin."}</p><button class="wide" data-act="backup">Yedek al</button></section>
  <section class="sec"><h2>Parsel sınırları (KML)</h2><p>${kmlNo.length ? `${kmlNo.length} taşınmazın sınırı yok.` : "Bütün taşınmazların sınırı var."}${kr.length ? ` ${kr.length} sınır kontrol bekliyor.` : ""}</p>${kmlNo.length || kr.length ? `<button class="link" data-act="kmlList">Listeyi gör</button>` : ""} <a class="link" href="https://parselsorgu.tkgm.gov.tr/" target="_blank" rel="noopener">TKGM Parsel Sorgu</a></section>` : ""}
  ${packs.length ? `<section class="sec"><h2>Telefondaki listeler</h2>${packs.map(x => `<div class="pk"><div><b>${esc(x.name)}</b><span>${x.properties.length} taşınmaz · ${C.fmtDate(x.loadedAt, false)} yüklendi</span></div>${x === pkg ? "<em>Açık</em>" : `<button data-act="usePk" data-id="${esc(x.id)}">Aç</button>`}<button data-act="delPk" data-id="${esc(x.id)}" aria-label="${esc(x.name)} listesini sil">Sil</button></div>`).join("")}</section>` : ""}
  <p class="foot">METS Saha ${C.VERSION}${est?.usage ? ` · ${Math.max(1, Math.round(est.usage / 1048576))} MB kullanılıyor` : ""}<br>${keep ? "Telefon bu kayıtları korumaya aldı." : keep === false ? "Telefon kalıcı koruma vermedi; sık yedek alın." : ""} Simge silinirse kayıtlar da silinir.</p>`;
}
const PROBLEM = list => list.length ? `<details ${list.length < 6 ? "open" : ""}><summary>${list.length} satırda sorun var</summary><ul>${list.slice(0, 50).map(x => `<li>${esc(x)}</li>`).join("")}</ul></details>` : "";
async function addFiles(files) {
  const kml = []; let other = 0;
  for (const f of files) {
    const u8 = new Uint8Array(await f.slice(0, 4).arrayBuffer()), zip = u8[0] === 0x50 && u8[1] === 0x4B, n = f.name.toLowerCase();
    try {
      if (zip && n.endsWith(".kmz")) { const z = unzipSync(new Uint8Array(await f.arrayBuffer()), { filter: x => /\.kml$/i.test(x.name) }); for (const k in z) kml.push([f.name, strFromU8(z[k])]); }
      else if (zip) { const z = await openZip(f); z.has("yedek.json") ? await restoreZip(z) : await addExcel(f.name, await f.arrayBuffer()); other++; }
      else if (u8[0] === 0xD0 && u8[1] === 0xCF) await addExcel(f.name, await f.arrayBuffer());
      else {
        const t = new TextDecoder().decode(await f.arrayBuffer()).replace(/^\ufeff/, "").trim();
        if (t.startsWith("<")) kml.push([f.name, t]);
        else { let x; try { x = JSON.parse(t); } catch { throw Error("Bu dosya tanınmadı. METS paketi, Excel (.xlsx), KML veya yedek seçin."); } other++;
          if (x.app === "METS_SAHA_CIHAZ_YEDEGI") await restoreOld(x); else await addPackage(C.readPackage(x)); }
      }
    } catch (e) { await ask({ title: "Dosya eklenmedi", text: `${f.name}\n${e.message}` }); }
  }
  if (kml.length) await addKml(kml);
  if (view === "files") renderFiles();
}
async function addPackage(next) {
  let old = packs.find(x => x.id === next.id || (x.exportId && x.exportId === next.id)), go1 = false;
  if (!old) { // aynı taşınmazlar başka listede varsa iş bölünmesin
    const best = packs.map(x => ({ x, n: C.matchLists(x.properties, next.properties).size })).sort((a, b) => b.n - a.n)[0];
    if (best?.n) { const v = await ask({ title: "Bu taşınmazlar telefonda var", text: `${next.properties.length} taşınmazın ${best.n} tanesi “${best.x.name}” listesinde bulunuyor.\n\nGüncellerseniz tespitler, notlar ve KML'ler korunur, yeni taşınmazlar eklenir.`, buttons: [["upd", "Var olan listeyi güncelle", "main"], ["sep", "Ayrı liste olarak ekle"], ["", "Vazgeç"]] }); if (!v) return; if (v === "upd") { old = best.x; go1 = true; } }
  }
  if (old) {
    if (!go1 && !await confirmBox("Bu liste telefonda var", `“${old.name}” güncellensin mi? Yaptığınız tespitler ve telefonda eklediğiniz KML'ler korunur.`, "Güncelle")) return;
    const m = C.mergePackage(old, next), rr = recsBy.get(old.id) || new Map(), keep = m.dropped.filter(p => C.touched(rr.get(p.id))), gone = m.dropped.length - keep.length; m.properties.push(...keep); delete m.dropped;
    await S.putPackage(m); packs[packs.indexOf(old)] = m; await usePackage(m.id); toast(`Liste güncellendi: ${m.properties.length} taşınmaz.${keep.length ? ` Yeni listede olmayan ${keep.length} tespitli taşınmaz korundu.` : ""}${gone ? ` Tespiti olmayan ${gone} taşınmaz çıktı.` : ""}`, 6000);
  } else { while (packs.some(x => x.name === next.name)) next.name += " (2)"; const age = Math.floor((Date.now() - Date.parse(next.createdAt)) / 864e5); await S.putPackage(next); packs.push(next); await usePackage(next.id); toast(`${next.properties.length} taşınmaz eklendi.${age > 30 ? ` Paket ${age} günlük; güncelliğini kontrol edin.` : ""}`, 5000); }
  go("#/liste");
}
async function addExcel(name, buf) {
  const { sheet, rows } = readXlsx(buf), g = guessColumns(rows), w = Math.max(...rows.map(r => r.length)), head = rows[g.row] || [];
  const sels = FIELDS.map(([k, t]) => `<label>${t}<select data-f="${k}"><option value="-1">— yok —</option>${Array.from({ length: w }, (_, i) => `<option value="${i}" ${g.map[k] === i ? "selected" : ""}>${esc(head[i] || `${i + 1}. sütun`)}</option>`).join("")}</select></label>`).join("");
  let res; const nm = name.replace(/\.xlsx$/i, "");
  const up = nm.toLocaleUpperCase("tr-TR");
  const guessIlce = ["AZİZİYE", "YAKUTİYE", "PALANDÖKEN"].find(x => up.includes(x)) || "";
  const fmtIlce = guessIlce ? guessIlce[0] + guessIlce.slice(1).toLocaleLowerCase("tr-TR") : "";
  const needDef = !(g.map.il >= 0 && g.map.ilce >= 0);
  const defHtml = needDef ? `<div class="pair"><label>Varsayılan İl<input id="xil" value="${esc(guessIlce ? "Erzurum" : "")}" placeholder="Örn. Erzurum"></label><label>Varsayılan İlçe<input id="xilce" value="${esc(fmtIlce)}" placeholder="Örn. Aziziye"></label></div>` : "";
  const ok = await ask({ title: "Excel listesini ekle", html: `<label>Listenin adı<input id="xn" value="${esc(nm)}"></label>${defHtml}<p class="dim">“${esc(sheet)}” sayfası. Sütunlar doğru mu?</p><div class="cols">${sels}</div><div id="xp"></div>`, buttons: [["", "Vazgeç"], ["1", "Ekle", "main"]], onOpen: d => {
    const calc = () => { const m = Object.fromEntries($$("[data-f]", d).map(s => [s.dataset.f, +s.value])); const defs = { il: $("#xil", d)?.value.trim() || "", ilce: $("#xilce", d)?.value.trim() || "" }; res = rowsToProperties(rows, g.row, m, defs); res.name = $("#xn", d).value.trim() || nm; $("#xp", d).innerHTML = `<p class="${res.props.length ? "good" : "bad"}"><b>${res.props.length} taşınmaz eklenecek.</b>${res.props[0] ? ` İlki: ${esc([res.props[0].ilce, res.props[0].mahalle, label(res.props[0]), res.props[0].yuzolcumu && `${res.props[0].yuzolcumu} m²`].filter(Boolean).join(", "))}` : " Parsel sütununu seçin."}</p>${PROBLEM(res.problems)}`; $(".main", d).disabled = !res.props.length; };
    d.oninput = calc; calc();
  } });
  $("#dlg").oninput = null; if (!ok) return;
  const old = packs.find(x => x.kind === "excel" && x.name === res.name);
  await addPackage({ id: old?.id || `EXCEL-${uuid()}`, kind: "excel", name: res.name, info: {}, createdAt: nowIso(), loadedAt: nowIso(), properties: res.props });
}
async function addContractsFile(file) {
  if (!pkg) return ask({ title: "Önce taşınmaz listesi ekleyin", text: "Sözleşmeler listedeki parsellerle eşleştirilir." });
  const buf = await file.arrayBuffer(), { sheet, rows } = readXlsx(buf), g = guessContractColumns(rows), w = Math.max(...rows.map(r => r.length)), head = rows[g.row] || [];
  const sels = CONTRACT_FIELDS.map(([k, t]) => `<label>${t}<select data-cf="${k}"><option value="-1">— yok —</option>${Array.from({ length: w }, (_, i) => `<option value="${i}" ${g.map[k] === i ? "selected" : ""}>${esc(head[i] || `${i + 1}. sütun`)}</option>`).join("")}</select></label>`).join("");
  let res;
  const ok = await ask({ title: "Sözleşme listesini ekle", html: `<p class="dim">“${esc(sheet)}” sayfası. Sütunlar doğru mu?</p><div class="cols">${sels}</div><div id="cp"></div>`, buttons: [["", "Vazgeç"], ["1", "Ekle", "main"]], onOpen: d => {
    const calc = () => {
      const m = Object.fromEntries($$("[data-cf]", d).map(x => [x.dataset.cf, +x.value]));
      res = rowsToContracts(rows, g.row, m, file.name);
      $("#cp", d).innerHTML = `<p class="${res.items.length ? "good" : "bad"}"><b>${res.items.length} sözleşme satırı okundu.</b>${res.items[0] ? ` İlki: ${esc([res.items[0].mahalle, res.items[0].ada && `${res.items[0].ada}/${res.items[0].parsel}`, res.items[0].type, res.items[0].holder].filter(Boolean).join(" · "))}` : ""}</p>${PROBLEM(res.problems)}`;
      $(".main", d).disabled = !res.items.length;
    };
    d.oninput = calc; calc();
  } });
  $("#dlg").oninput = null; if (!ok) return;
  const byId = new Map(), miss = [], amb = [], conf = [], inc = [];
  for (const row of res.items) {
    const m = C.matchContract(row, pkg.properties);
    const desc = [row.mahalle, row.tasinmazNo ? `No ${row.tasinmazNo}` : [row.ada, row.parsel].filter(Boolean).join("/"), row.type, row.holder].filter(Boolean).join(" · ");
    if (m.status === "matched") (byId.get(m.p.id) || byId.set(m.p.id, []).get(m.p.id)).push({ type: row.type, holder: row.holder, start: row.start, end: row.end, no: row.no, src: row.src, at: row.at });
    else if (m.status === "ambiguous") amb.push(`${desc} (${m.items.length} parsele uyuyor)`);
    else if (m.status === "conflict") conf.push(`${desc} (taşınmaz no çelişiyor)`);
    else if (m.status === "incomplete") inc.push(`${desc} (eksik bilgi)`);
    else miss.push(desc);
  }
  const bound = [...byId.values()].reduce((a, x) => a + x.length, 0);
  const ul = a => `<ul>${a.slice(0, 60).map(x => `<li>${esc(x)}</li>`).join("")}</ul>`;
  const reportHtml = `${res.problems.length ? `<p class="bad"><b>Kontrol edin (${res.problems.length}):</b></p>${ul(res.problems)}` : ""}${conf.length ? `<p class="bad"><b>Taşınmaz no çelişiyor (${conf.length}):</b></p>${ul(conf)}` : ""}${inc.length ? `<p class="bad"><b>Eksik bilgi (${inc.length}):</b></p>${ul(inc)}` : ""}${amb.length ? `<p class="bad"><b>Belirsiz – bağlanmadı (${amb.length}):</b></p>${ul(amb)}` : ""}${miss.length ? `<p><b>Bulunamayan (${miss.length}):</b></p>${ul(miss)}` : ""}`;
  if (!bound) {
    return ask({ title: "Hiçbir sözleşme bağlanmadı", html: `<p class="bad"><b>Eşleşen satır bulunamadı; mevcut sözleşmeler değiştirilmedi.</b></p>${reportHtml}` });
  }
  let mode = "add";
  const oldCount = pkg.properties.filter(p => p.contracts?.length).length;
  if (oldCount) {
    const v = await ask({ title: "Var olan sözleşmeler", text: `Bu listede ${oldCount} parselde daha önce yüklenmiş sözleşmeler var. ${bound} satır (${byId.size} parsel) eşleşti. Yeni liste ne yapılsın?`, buttons: [["add", "Ekle", "main"], ["replace", "Öncekilerin yerine koy"], ["", "Vazgeç"]] });
    if (!v) return; mode = v;
    if (mode === "replace" && !await confirmBox("Eski sözleşmeler silinecek", `${oldCount} parselin eski sözleşmesi silinecek ve yerine ${bound} satır (${byId.size} parsel) yazılacak. Devam edilsin mi?`, "Yerine koy", "danger")) return;
  }
  const backup = pkg.properties.map(p => [p, p.contracts ? p.contracts.map(c => ({ ...c })) : undefined]);
  for (const p of pkg.properties) {
    const add = byId.get(p.id);
    if (mode === "replace") p.contracts = add ? C.mergeContracts([], add, "replace") : [];
    else if (add) p.contracts = C.mergeContracts(p.contracts || [], add, "add");
  }
  try { await S.putPackage(pkg); } catch (e) {
    for (const [p, old] of backup) { if (old === undefined) delete p.contracts; else p.contracts = old; }
    alarm(e.message); return;
  }
  await ask({ title: "Sözleşme sonucu", html: `<p class="good"><b>${bound} sözleşme satırı bağlandı (${byId.size} parsel).</b></p>${reportHtml}` });
  if (view === "files") renderFiles(); if (cur) renderRecord();
}
async function addBatch(files) {
  let entries = [];
  const bad = [];
  for (const f of files) {
    const u8 = new Uint8Array(await f.slice(0, 4).arrayBuffer()), isZip = u8[0] === 0x50 && u8[1] === 0x4B, nm = f.name.toLowerCase();
    try {
      if (isZip && !nm.endsWith(".kmz") && !nm.endsWith(".xlsx")) {
        const z = await openZip(f);
        if (z.has("yedek.json")) { await restoreZip(z); return; }
        for (const k of z.names()) {
          const kn = k.normalize("NFC");
          if (kn.startsWith("__MACOSX/") || kn.split("/").pop().startsWith(".")) continue;
          const kl = kn.toLowerCase();
          if (kl.endsWith(".xlsx") || kl.endsWith(".xls") || kl.endsWith(".kml") || kl.endsWith(".kmz")) {
            entries.push({ path: kn, name: kn.split("/").pop(), bytes: () => z.get(k) });
          }
        }
      } else if (nm.endsWith(".xlsx") || nm.endsWith(".xls") || nm.endsWith(".kml") || nm.endsWith(".kmz")) {
        const fn = f.name.normalize("NFC");
        entries.push({ path: fn, name: fn, bytes: async () => new Uint8Array(await f.arrayBuffer()) });
      }
    } catch (e) { bad.push(`${f.name}: ${e.message || "okunamadı"}`); }
  }
  if (!entries.length) return ask({ title: "Dosya bulunamadı", text: bad.length ? bad.join("\n") : "ZIP veya seçim içinde .xlsx/.kml dosyası yok." });

  const xlFiles = entries.filter(x => /\.xlsx?$/i.test(x.name));
  const kmlFiles = entries.filter(x => /\.km[lz]$/i.test(x.name));
  const unknown = entries.filter(x => !C.detectDistrict(x.path));
  let fallbackIlce = "";
  if (unknown.length) {
    const v = await ask({ title: "İlçe belirlenemedi", text: `${unknown.length} dosyanın adında ilçe bulunamadı (örnek: ${unknown[0].name}). Hangi ilçeye eklensin?`, buttons: [["Aziziye", "Aziziye"], ["Yakutiye", "Yakutiye"], ["Palandöken", "Palandöken"], ["", "Vazgeç"]] });
    if (!v) return;
    fallbackIlce = v;
  }

  let cancelled = false;
  const dlg = $("#dlg"); if (dlg.open) dlg.close();
  dlg.innerHTML = `<h2>Toplu yükleme hazırlanıyor…</h2><p id="bp" class="dim">0 / ${entries.length}</p><div class="btns"><button type="button" id="bCancel">İptal</button></div>`;
  dlg.oncancel = e => { e.preventDefault(); cancelled = true; };
  dlg.showModal();
  $("#bCancel", dlg).onclick = () => { cancelled = true; };

  const stagedByDist = new Map();
  const kmlRowsAll = [], kmlFilesCount = kmlFiles.length, xlMahs = new Set();
  let doneN = 0;
  const tick = () => { $("#bp", dlg).textContent = `${++doneN} / ${entries.length}`; };

  for (const x of xlFiles) {
    if (cancelled) break;
    try {
      const dist = C.detectDistrict(x.path) || fallbackIlce;
      const bytes = await x.bytes();
      if (!bytes) throw Error("ZIP parçası okunamadı");
      const { rows } = readXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      const g = guessColumns(rows);
      const res = rowsToProperties(rows, g.row, g.map, { il: "Erzurum", ilce: dist });
      if (!stagedByDist.has(dist)) stagedByDist.set(dist, { props: [], mahs: new Set() });
      const bucket = stagedByDist.get(dist);
      for (const p of res.props) { bucket.props.push(p); bucket.mahs.add(C.placeName(p.mahalle)); xlMahs.add(`${C.placeName(dist)}|${C.placeName(p.mahalle)}`); }
    } catch (e) { bad.push(`${x.name}: ${e.message || "Excel okunamadı"}`); }
    tick();
    if (doneN % 10 === 0) await new Promise(r => setTimeout(r, 0));
  }

  const kmlMahs = new Set();
  for (const x of kmlFiles) {
    if (cancelled) break;
    try {
      const dist = C.detectDistrict(x.path) || fallbackIlce;
      const bytes = await x.bytes();
      if (!bytes) throw Error("ZIP parçası okunamadı");
      if (x.name.toLowerCase().endsWith(".kmz")) {
        const z = unzipSync(bytes, { filter: y => /\.kml$/i.test(y.name) });
        for (const k in z) { const rr = C.readKml(strFromU8(z[k]), x.name); for (const r of rr) { if (!r.ilce) r.ilce = dist; kmlMahs.add(`${C.placeName(r.ilce)}|${C.placeName(r.mahalle)}`); kmlRowsAll.push(r); } }
      } else {
        const rr = C.readKml(new TextDecoder().decode(bytes).replace(/^\ufeff/, ""), x.name);
        for (const r of rr) { if (!r.ilce) r.ilce = dist; kmlMahs.add(`${C.placeName(r.ilce)}|${C.placeName(r.mahalle)}`); kmlRowsAll.push(r); }
      }
    } catch (e) { bad.push(`${x.name}: ${e.message || "KML okunamadı"}`); }
    tick();
    if (doneN % 10 === 0) await new Promise(r => setTimeout(r, 0));
  }
  dlg.oncancel = null; if (dlg.open) dlg.close();
  if (cancelled) return toast("Toplu yükleme iptal edildi.");

  // Mevcut ayrı Excel listeleriyle zeminId/tasinmazNo çakışması kontrolü (METS paketleri taşınmaz!)
  const newNoToDist = new Map();
  for (const [dist, bucket] of stagedByDist) {
    for (const p of bucket.props) {
      for (const n of [p.zeminId, p.tasinmazNo]) { const k = C.str(n); if (k) newNoToDist.set(k, dist); }
    }
  }
  const overlapPks = [];
  for (const pk of packs) {
    if (pk.kind !== "excel") continue; // METS paketleri taşınmaz
    const isTarget = [...stagedByDist.keys()].some(d => C.placeName(pk.name) === C.placeName(d));
    if (isTarget) continue;
    const hit = pk.properties.some(p => [p.zeminId, p.tasinmazNo].some(n => { const k = C.str(n); return k && newNoToDist.has(k); }));
    if (hit) overlapPks.push(pk);
  }
  let moveChoice = "keep";
  if (overlapPks.length) {
    const v = await ask({
      title: "Aynı parseller başka listede var",
      text: `${overlapPks.map(x => `“${x.name}”`).join(", ")} listelerinde bu ZIP ile çakışan parseller bulundu. Ne yapılsın?`,
      buttons: [["move", "Var olan listeleri ilçe listesine taşı", "main"], ["keep", "Ayrı kalsın"], ["", "Vazgeç"]]
    });
    if (!v) return;
    moveChoice = v;
  }

  // Paketleri bellekte hazırla (henüz IndexedDB'ye yazma)
  const nextPacks = new Map(packs.map(p => [p.id, structuredClone(p)]));
  const moveOps = [], delPkgIds = [];
  const touchedDist = [];
  let keptTotal = 0, goneTotal = 0;

  for (const [dist, bucket] of stagedByDist) {
    let old = [...nextPacks.values()].find(p => p.kind === "excel" && C.placeName(p.name) === C.placeName(dist));
    if (!old) old = { id: `DIST-${C.placeName(dist) || uuid()}`, kind: "excel", name: dist, info: {}, createdAt: nowIso(), loadedAt: nowIso(), properties: [] };
    const merged = C.mergeNeighborhoods(old, bucket.props, recsBy.get(old.id));
    keptTotal += merged.keptCount || 0;
    goneTotal += merged.goneCount || 0;
    delete merged.keptCount; delete merged.goneCount;
    nextPacks.set(merged.id, merged);
    touchedDist.push({ dist, id: merged.id, mahCount: bucket.mahs.size, parcelCount: bucket.props.length });
  }

  // Seçildiyse ayrı Excel listelerindeki eşleşen parsel/kayıtları ilçe listesine taşıma planı
  const moveConflicts = [];
  const partialUpdatePkgIds = new Set();
  if (moveChoice === "move") {
    const claimedTargets = new Set();
    const targetByNo = new Map();
    const addT = (k, v) => { if (!k) return; let arr = targetByNo.get(k); if (!arr) { arr = []; targetByNo.set(k, arr); } arr.push(v); };
    for (const td of touchedDist) {
      const dstPk = nextPacks.get(td.id);
      for (const dp of dstPk.properties) {
        if (C.str(dp.tasinmazNo)) addT(`TN:${C.str(dp.tasinmazNo)}`, { pk: dstPk, p: dp });
        if (C.str(dp.zeminId)) addT(`ZM:${C.str(dp.zeminId)}`, { pk: dstPk, p: dp });
      }
    }
    const pickTarget = sp => {
      const tn = C.str(sp.tasinmazNo), zm = C.str(sp.zeminId);
      if (tn) {
        const c1 = targetByNo.get(`TN:${tn}`) || [];
        if (c1.length === 1) return c1[0];
        if (c1.length > 1) return null;
      }
      if (zm) {
        const c2 = targetByNo.get(`ZM:${zm}`) || [];
        if (c2.length === 1) return c2[0];
        if (c2.length > 1) {
          if (tn) {
            const byTn = c2.filter(x => C.str(x.p.tasinmazNo) === tn);
            if (byTn.length === 1) return byTn[0];
          }
          const spShare = C.str(sp.hazinePayi).replace(/\s+/g, "").toLowerCase();
          if (spShare) {
            const bySh = c2.filter(x => C.str(x.p.hazinePayi).replace(/\s+/g, "").toLowerCase() === spShare);
            if (bySh.length === 1) return bySh[0];
          }
          return null; // tek aday yok -> taşıma
        }
      }
      return null;
    };
    for (const srcPk of overlapPks) {
      const srcRecs = recsBy.get(srcPk.id) || new Map();
      const stayedProps = [];
      let movedAny = false;
      for (const sp of srcPk.properties) {
        const hit = pickTarget(sp);
        if (!hit) { stayedProps.push(sp); continue; }
        const r = srcRecs.get(sp.id);
        const dstRecs = recsBy.get(hit.pk.id) || new Map();
        const dstRec = dstRecs.get(hit.p.id);
        const tk = JSON.stringify([hit.pk.id, hit.p.id]);
        if (r && C.touched(r) && ((dstRec && C.touched(dstRec)) || claimedTargets.has(tk))) {
          moveConflicts.push(`${sp.mahalle || ""} ${label(sp)}`.trim());
          stayedProps.push(sp);
          continue;
        }
        // KML ve sözleşmeleri taşı
        if (sp.kml?.mobileAddedAt && C.geometry(sp).length && !C.geometry(hit.p).length) {
          hit.p.geometry = sp.geometry; hit.p.kml = sp.kml;
          if (C.parcelHoles(sp).length) hit.p.holes = C.parcelHoles(sp);
          if (C.parcelParts(sp).length) hit.p.extraParts = C.parcelParts(sp);
        }
        if (sp.contracts?.length) hit.p.contracts = C.mergeContracts(hit.p.contracts || [], sp.contracts, "add");
        if (!C.str(hit.p.cinsi) && C.str(sp.cinsi)) hit.p.cinsi = sp.cinsi;
        if (!C.str(hit.p.hazinePayi) && C.str(sp.hazinePayi)) hit.p.hazinePayi = sp.hazinePayi;
        if (r) {
          if (dstRec && C.touched(dstRec)) {
            moveConflicts.push(`${sp.mahalle || ""} ${label(sp)}`.trim());
            stayedProps.push(sp);
            continue;
          }
          claimedTargets.add(tk);
          moveOps.push({ fromPkgId: srcPk.id, toPkgId: hit.pk.id, fromPropId: sp.id, toPropId: hit.p.id, record: r });
        }
        movedAny = true;
      }
      if (!stayedProps.length) {
        delPkgIds.push(srcPk.id);
        nextPacks.delete(srcPk.id);
      } else if (movedAny) {
        const clonedSrc = nextPacks.get(srcPk.id);
        clonedSrc.properties = stayedProps;
        partialUpdatePkgIds.add(srcPk.id);
      }
    }
  }

  // KML'leri bütün listelerle tek Map indeksi üzerinden eşleştir; masaüstü sınırını ezme
  const allProps = [...nextPacks.values()].flatMap(p => p.properties);
  const idx = C.createKmlIndex(allProps);
  const mergedKml = C.mergeKmlRows(kmlRowsAll);
  const unmatched = []; let kmlMatched = 0, deskKept = 0;
  const touchedPkgIds = new Set(touchedDist.map(x => x.id));
  for (const row of mergedKml) {
    const m = C.matchKmlFast(row, idx);
    if (!m.items.length) { unmatched.push(`${row.mahalle || "—"} · ${row.ada ? `${row.ada}/` : ""}${row.parsel || "—"} · Zemin ${row.takbisno || "—"}`); continue; }
    for (const p of m.items) {
      if (C.geometry(p).length && p.kml?.status === "matched" && !p.kml.mobileAddedAt) { deskKept++; continue; }
      C.applyKmlFast(row, p, m.sure, m.method, idx);
      kmlMatched++;
      const owner = [...nextPacks.values()].find(pk => pk.properties.includes(p));
      if (owner) touchedPkgIds.add(owner.id);
    }
  }
  const noKmlMah = [...xlMahs].filter(k => !kmlMahs.has(k));
  const noXlMah = [...kmlMahs].filter(k => !xlMahs.has(k) && !allProps.some(p => `${C.placeName(p.ilce)}|${C.placeName(p.mahalle)}` === k));
  const withGeo = [...touchedPkgIds].flatMap(id => nextPacks.get(id).properties).filter(p => C.geometry(p).length).length;
  const totalP = [...touchedPkgIds].flatMap(id => nextPacks.get(id).properties).length;

  const ul = a => `<ul>${a.slice(0, 40).map(x => `<li>${esc(x)}</li>`).join("")}</ul>`;
  const ok = await ask({
    title: "Toplu yükleme özeti",
    html: `<p><b>${touchedDist.length} ilçe listesi · ${xlMahs.size} mahalle (Excel) · ${kmlFilesCount} KML dosyası</b></p>
      <p>Toplam parsel: <b>${totalP}</b> · Sınırlı: <b>${withGeo}</b> · Sınırsız: <b>${totalP - withGeo}</b> · Eşleşen poligon: <b>${kmlMatched}</b>${deskKept ? ` · Masaüstü sınırı korundu: <b>${deskKept}</b>` : ""}</p>
      ${keptTotal || goneTotal ? `<p>Yeni Excel'de olmayan <b>${keptTotal}</b> tespitli taşınmaz korundu, <b>${goneTotal}</b> taşınmaz listeden çıkacak.</p>` : ""}
      ${moveOps.length ? `<p>Taşınacak kayıt: <b>${moveOps.length}</b> (${delPkgIds.length} eski liste silinecek).</p>` : ""}${moveConflicts.length ? `<p class="bad"><b>${moveConflicts.length} parselde iki ayrı tespit var, taşınmadı:</b> ${esc(moveConflicts.slice(0, 20).join(", "))}</p>` : ""}
      ${noKmlMah.length ? `<p><b>KML'si olmayan mahalle (${noKmlMah.length}):</b> ${esc(noKmlMah.slice(0, 10).map(x => x.split("|")[1]).join(", "))}</p>` : ""}
      ${noXlMah.length ? `<p><b>Excel'i olmayan KML (${noXlMah.length}):</b> ${esc(noXlMah.slice(0, 10).map(x => x.split("|")[1]).join(", "))}</p>` : ""}
      ${unmatched.length ? `<details><summary>Listede yok (${unmatched.length})</summary>${ul(unmatched)}</details>` : ""}
      ${bad.length ? `<details><summary>Okunamayan dosya (${bad.length})</summary>${ul(bad)}</details>` : ""}`,
    buttons: [["", "Vazgeç"], ["1", "Kaydet", "main"]]
  });
  if (!ok) return;

  const putList = [...new Set([...touchedPkgIds, ...partialUpdatePkgIds])].map(id => nextPacks.get(id)).filter(Boolean);
  try {
    await S.applyBatch({ put: putList, moves: moveOps, del: delPkgIds });
  } catch (e) {
    alarm(`Toplu yükleme kaydedilemedi: ${e.message || e}`);
    return;
  }
  // Bellek güncellemesi yalnızca veritabanı işlemi başarılıysa yapılır
  for (const pk of putList) {
    const i = packs.findIndex(x => x.id === pk.id);
    if (i >= 0) packs[i] = pk; else packs.push(pk);
    if (!recsBy.has(pk.id)) recsBy.set(pk.id, new Map());
  }
  for (const m of moveOps) {
    const fromM = recsBy.get(m.fromPkgId), toM = recsBy.get(m.toPkgId);
    if (fromM) fromM.delete(m.fromPropId);
    if (toM) toM.set(m.toPropId, { ...m.record, propertyId: m.toPropId });
  }
  for (const id of delPkgIds) {
    const i = packs.findIndex(x => x.id === id);
    if (i >= 0) packs.splice(i, 1);
    recsBy.delete(id);
  }
  if ((!pkg || delPkgIds.includes(pkg.id)) && packs.length) await usePackage(packs[0].id);
  else if (pkg) await usePackage(pkg.id);
  toast(`Toplu yükleme tamamlandı: ${kmlMatched} sınır işlendi.`, 5000);
  if (view === "files") renderFiles();
}
async function addKml(list, only = null) {
  if (!pkg) return ask({ title: "Önce taşınmaz listesi ekleyin", text: "KML dosyaları listedeki parsellerle eşleştirilir." });
  const ok = [], rev = [], no = [], P = only ? [only] : packs.flatMap(pk => pk.properties), idx = C.createKmlIndex(P), touchedPks = new Set();
  const rawRows = [];
  for (const [name, text] of list) {
    let rows; try { rows = C.readKml(text, name); } catch (e) { no.push(e.message); continue; }
    if (!rows.length) no.push(`${name}: içinde parsel sınırı yok`);
    rawRows.push(...rows);
  }
  for (const row of C.mergeKmlRows(rawRows)) {
    const t = `${row.mahalle || row.name || "—"} · ${row.ada ? `${row.ada}/` : ""}${row.parsel || "—"} · Zemin ${row.takbisno || "—"}`;
    const m = C.matchKmlFast(row, idx); let hit = m.items;
    if (only) { if (hit.length && !hit.includes(only)) { no.push(`${t}: başka bir parselin KML'i`); continue; } if (!hit.length && (row.parsel || rawRows.length > 1)) { no.push(`${t}: ${label(only)} ile eşleşmiyor`); continue; } hit = [only]; }
    if (!hit.length) { no.push(`${t}: listede yok`); continue; }
    if (hit.length > 1 && !m.sure) { no.push(`${t}: ${hit.length} parsele uyuyor, ilçe/mahalle bilgisi eksik`); continue; }
    for (const p of hit) { if (C.geometry(p).length && p.kml?.status === "matched" && !p.kml.mobileAddedAt) { no.push(`${t}: masaüstünden gelen sınırı zaten var`); continue; } const why = C.applyKmlFast(row, p, m.sure, m.method || "manual", idx); why.length ? rev.push(`${label(p)}: ${why.join(", ")}`) : ok.push(label(p)); const owner = packs.find(pk => pk.properties.includes(p)); if (owner) touchedPks.add(owner); }
  }
  if (ok.length || rev.length) { try { for (const pk of touchedPks) await S.putPackage(pk); } catch (e) { alarm(e.message); return; } }
  mapFit = true; const ul = a => `<ul>${a.slice(0, 60).map(x => `<li>${esc(x)}</li>`).join("")}</ul>`;
  await ask({ title: "KML sonucu", html: `<p class="good"><b>${ok.length} parselin sınırı eklendi.</b></p>${rev.length ? `<p class="bad"><b>${rev.length} sınır eklendi, kontrol edin:</b></p>${ul(rev)}` : ""}${no.length ? `<p><b>${no.length} kayıt eklenmedi:</b></p>${ul(no)}` : ""}` });
  if (cur) renderPlace();
}
/* dışarı verme: dosya önce hazırlanır, sonra kullanıcı dokunuşuyla paylaşılır/kaydedilir */
async function deliver(name, blob, note = "") {
  const file = new File([blob], name, { type: blob.type }), url = URL.createObjectURL(file), can = (() => { try { return !!navigator.canShare?.({ files: [file] }); } catch { return false; } })();
  const v = await ask({ title: "Dosya hazır", html: `<p><b>${esc(name)}</b><br>${(blob.size / 1048576).toLocaleString("tr-TR", { maximumFractionDigits: 1 })} MB</p><p>${esc(note)}Kişisel veri içerir; “Dosyalar'a Kaydet” ile saklayın, mesajlaşma uygulamalarıyla göndermeyin.</p><div class="btns">${can ? '<button type="button" class="main" id="shareF">Kaydet / paylaş</button>' : ""}<a class="btn ${can ? "" : "main"}" id="dlF" href="${url}" download="${esc(name)}">İndir</a></div><p id="dlq" hidden><b>Dosyanın kaydedildiğini gördünüz mü?</b></p>`, buttons: [["", "Hayır / kapat"], ["1", "Evet, kaydedildi", "main"]], onOpen: d => {
    const yes = $(".dlg-btns .main", d); yes.disabled = true; const q = () => { yes.disabled = false; $("#dlq", d).hidden = false; };
    $("#shareF", d)?.addEventListener("click", () => navigator.share({ files: [file] }).then(q, e => { if (e.name !== "AbortError") toast("Paylaşım açılamadı, “İndir”i deneyin."); }));
    $("#dlF", d).addEventListener("click", () => setTimeout(q, 600));
  } });
  setTimeout(() => URL.revokeObjectURL(url), 5000); return !!v;
}
const stamp = () => { const d = new Date(); return `${C.dayKey(d)}_${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`; };
const safe = s => String(s || "").normalize("NFC").replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "liste";
async function markExported(list, at, field = "lastExportedAt") { const L2 = list.map(r => { const c = structuredClone(r); c.saha[field] = at; return c; }); for (let i = 0; i < L2.length; i += 200) await store(L2.slice(i, i + 200)); }
async function busy(text, work) { const d = $("#dlg"); if (d.open) d.close(); d.innerHTML = `<h2>${esc(text)}</h2><p class="dim">Bu ekranı kapatmayın.</p>`; d.oncancel = e => e.preventDefault(); d.showModal(); await new Promise(r => setTimeout(r, 30)); try { return await work(); } finally { d.oncancel = null; if (d.open) d.close(); } }
const readPhoto = async m => { const x = m.id ? await S.photo(m.id) : null; return x ? new Blob([x.buf], { type: x.type }) : null; };
async function outMets() {
  const at = nowIso(), all = [...recs.values()].filter(C.touched), fresh = all.filter(C.isUnsent); let list = all, lost = 0;
  if (fresh.length && fresh.length < all.length) { const v = await ask({ title: "Hangi tespitler?", text: "Daha önce METS dosyasına giren tespitler var.", buttons: [["new", `Yalnız yeniler (${fresh.length})`, "main"], ["all", `Hepsi (${all.length})`]] }); if (!v) return; if (v === "new") list = fresh; }
  const blob = await busy("Sonuç dosyası hazırlanıyor…", async () => {
    const { app, ...head } = { app: 0, packageId: pkg.exportId || pkg.id, exportedAt: at, pwaVersion: C.VERSION }, parts = [`{"app":"METS_SAHA_SONUCLARI","schemaVersion":4,${JSON.stringify(head).slice(1, -1)},"results":[`];
    for (const [i, r] of list.entries()) { const ph = []; const c = structuredClone(r); c.saha.photoMeta = []; for (const m of r.saha.photoMeta || []) { const b = await readPhoto(m); if (b) { ph.push(await dataUrl(b)); c.saha.photoMeta.push(m); } else lost++; } parts.push(new Blob([(i ? "," : "") + JSON.stringify(C.exportRecord(c, ph, pkg.properties.find(p => p.id === r.propertyId)))])); }
    parts.push(`],"kmlUpdates":${JSON.stringify(C.kmlUpdates(pkg))}}`); return new Blob(parts, { type: "application/json" });
  });
  if (await deliver(`METS_Saha_Sonuclari_${stamp()}.json`, blob, `${list.length} tespit.${lost ? ` ${lost} fotoğraf okunamadı!` : ""} `)) { await markExported(list, at); toast(`${list.length} tespit aktarıldı olarak işaretlendi.`); renderFiles(); }
}
const COLS = [["İl", 10], ["İlçe", 14], ["Mahalle", 18], ["Ada", 8], ["Parsel", 8], ["Yüzölçümü (m²)", 14], ["Cinsi", 20], ["Taşınmaz No", 14], ["Durum", 14], ["Tespit Tarihi", 16], ["Tespit Sonucu", 20], ["Kullanım Amacı", 14], ["Kullanım Alanı (m²)", 14], ["Çizilen Alan (m²)", 14], ["Kullanım Başlangıcı", 14], ["Kullanıcı / Şagil", 24], ["T.C. / VKN", 14], ["Adres / İletişim", 28], ["Açıklama", 40], ["İmza Durumu", 18], ["Tekrar Gitme Nedeni", 20], ["Büroda Yapılacaklar", 26], ["Saha Notu", 26], ["Enlem", 11], ["Boylam", 11], ["GPS Hassasiyeti (m)", 12], ["Fotoğraf", 9], ["Başlangıç Dayanağı", 18], ["İşgal Aralığı (bulgular)", 34], ["Kullananın Beyanı", 30], ["Sözleşme / İzin", 12], ["Payı Var mı", 12], ["Yapı Kimin", 16], ["Ecrimisil Bilgisi", 28], ["Önceki Tespit", 13], ["Önceki Sonuç", 18], ["Önceki Kullanan", 22], ["Önceki Alan (m²)", 13], ["Alan Değişimi (%)", 12], ["Tespit Yöntemi", 14], ["Sıradaki Süre", 22], ["Son Gün", 13], ["Hazine Payı", 14]].map(([title, width]) => ({ title, width }));
function more(p, r, t) {
  const okShare = (() => { const v = C.shareOf(p, r), sh = C.parseShare(v); return sh.ok && !sh.empty ? v : ""; })();
  if (!t) return [...Array(15).fill(""), okShare];
  const s = r.saha, occ = C.OCCUPIED.includes(C.str(r.report.tespitSonucu)), q = occ ? s.rights || {} : {}, o = C.previous(r), c = C.changes(r), d = C.deadline(r);
  return [occ ? s.startBasis || "" : "", occ ? C.bracketText(C.bracket(C.datingOf(r))) : "", occ ? [...(s.claims || []), s.statement].filter(Boolean).join(" · ") : "", q.contract || "", q.share || "", q.building || "", occ ? s.takdirBilgi || "" : "", C.dayText(o?.day), C.str(o?.report.tespitSonucu), C.str(o?.report.kullaniciAdi), o?.area || "", c?.pct != null ? Math.round(c.pct) : "", s.bulkAction ? "Toplu kayıt" : "Tek tek", d?.step || "", C.dayText(d?.due), okShare];
}
function excelRows() {
  const num = v => C.parseNumber(v) ?? C.str(v);
  return [...pkg.properties].sort(byNo).map(p => { const r = recOf(p), t = C.touched(r), rep = t ? r.report : {}, s = r?.saha || {}, d = C.str(rep.baslangicTarihi).split("-"); return [p.il, p.ilce, p.mahalle, C.str(p.ada), C.str(p.parsel), num(p.yuzolcumu), p.cinsi, C.str(p.tasinmazNo || p.zeminId), C.STATE_TEXT[C.stateOf(r)], t ? C.fmtDate(r.status === "completed" || s.completedAt ? s.completedAt : s.updatedAt) : "", C.str(rep.tespitSonucu), C.str(rep.kullanimAmaclari), num(rep.kullanimAlani), s.occupationAreaM2 || "", d.length === 3 ? d.reverse().join(".") : "", C.str(rep.kullaniciAdi), C.str(rep.kullaniciKimlik), C.str(rep.kullaniciAdres), C.str(rep.aciklama), C.str(rep.imzaDurumu), s.revisit?.required ? s.revisit.reason : "", (s.officeTasks || []).join(", "), [...(s.fieldNoteTags || []), s.fieldNote].filter(Boolean).join(" · "), s.gps ? s.gps.lat.toFixed(6) : "", s.gps ? s.gps.lon.toFixed(6) : "", s.gps ? Math.round(s.gps.accuracy || 0) : "", (s.photoMeta || []).length || "", ...more(p, r, t)]; });
}
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
async function outExcel(zip) {
  const at = nowIso(), list = [...recs.values()].filter(C.touched), base = `Saha_${safe(pkg.name)}_${stamp()}`, x = writeXlsx("Saha Tespit", COLS, excelRows());
  let blob = new Blob([x], { type: XLSX }), lost = 0;
  if (zip) blob = await busy("Fotoğraflar toplanıyor…", () => zipBlob(async add => {
    await add(`${base}.xlsx`, x); const used = new Map();
    for (const p of pkg.properties) { const r = recOf(p); if (!r) continue; let dir = safe(`${p.mahalle || ""}_${p.ada || "0"}_${p.parsel}`); const k = used.get(dir) || 0; used.set(dir, k + 1); if (k) dir += `_${safe(p.tasinmazNo || p.zeminId || k + 1)}`; for (const x of [r, ...(r.rounds || [])]) { let i = 0; const sub = x === r ? "" : `Onceki_${C.tespitDay(x)}/`; for (const m of x.saha.photoMeta || []) { const b = await readPhoto(m); if (b) await add(`Fotograflar/${dir}/${sub}${++i}_${safe(m.type)}.jpg`, stampJpeg(new Uint8Array(await b.arrayBuffer()), { at: m.at, gps: m.gps, text: `${p.ilce || ""} ${p.mahalle || ""} ${label(p)} ${m.type}` })); else lost++; } } if (r.signature?.startsWith("data:image/png")) await add(`Fotograflar/${dir}/Imza.png`, new Uint8Array(await (await unData(r.signature)).arrayBuffer())); }
  }));
  if (await deliver(`${base}.${zip ? "zip" : "xlsx"}`, blob, lost ? `${lost} fotoğraf okunamadı! ` : "") && list.length) { await markExported(list, at, zip ? "zipAt" : "excelAt"); renderFiles(); }
}
function unData(u) { const [h, b] = u.split(","), s = atob(b), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return new Blob([a], { type: h.slice(5).split(";")[0] }); }
/** ZIP'i parça parça Blob'a yazar; bütün fotoğrafları aynı anda bellekte tutmaz. */
async function zipBlob(fill) {
  const parts = []; let err = null, end; const done = new Promise(r => { end = r; });
  const z = new Zip((e, d, last) => { if (e) { err = e; end(); } else { parts.push(new Blob([d])); if (last) end(); } });
  await fill(async (name, u8) => { const f = new ZipPassThrough(name); z.add(f); f.push(u8, true); if (err) throw err; });
  z.end(); await done; if (err) throw err; return new Blob(parts, { type: "application/zip" });
}
const PART = 60 * 1048576; // iPhone paylaşımında takılmasın diye büyük yedek, her biri tek başına açılabilen parçalara bölünür
async function backup() {
  await flush().catch(() => {}); const at = nowIso(), rows = [];
  for (const x of packs) for (const r of (recsBy.get(x.id) || new Map()).values()) rows.push([x.id, cur?.dirty && x === pkg && r.propertyId === cur.r.propertyId ? cur.r : r]); // yazılamayan son hal de yedeğe girsin
  if (cur?.dirty && !recs.has(cur.r.propertyId)) rows.push([pkg.id, cur.r]);
  const plan = await busy("Yedek planlanıyor…", async () => { const parts = [[]]; let size = 0; for (const e of rows) { let n = 0; for (const id of C.photoIds(e[1])) n += (await S.photo(id))?.buf.byteLength || 0; if (size && size + n > PART) { parts.push([]); size = 0; } parts.at(-1).push(e); size += n; } return parts; });
  const st = stamp();
  for (const [i, part] of plan.entries()) {
    const many = plan.length > 1 ? `_${i + 1}-${plan.length}` : ""; let ph = 0, lost = 0;
    const blob = await busy(many ? `Yedek ${i + 1} / ${plan.length} hazırlanıyor…` : "Yedek hazırlanıyor…", () => zipBlob(async add => {
      const records = {}; for (const x of packs) records[x.id] = part.filter(e => e[0] === x.id).map(e => e[1]);
      await add("yedek.json", strToU8(JSON.stringify({ app: "METS_SAHA2_YEDEK", version: 2, appVersion: C.VERSION, at, part: i + 1, parts: plan.length, people, packages: packs, records })));
      for (const [, r] of part) for (const id of C.photoIds(r)) { const b = await readPhoto({ id }); if (b) { await add(`foto/${id}`, new Uint8Array(await b.arrayBuffer())); ph++; } else lost++; }
    }));
    if (!await deliver(`METS_Saha2_Yedek_${st}${many}.zip`, blob, `${many ? `${plan.length} parçanın ${i + 1}. parçası. ` : ""}${packs.length} liste, ${part.length} kayıt, ${ph} fotoğraf.${lost ? ` ${lost} fotoğraf okunamadı!` : ""} `)) { if (many) toast("Yedek yarım kaldı; yedeklendi sayılmadı.", 5000); return; }
  }
  await S.kvSet("backupAt", at); pref("backupAt", at); toast("Yedek tarihi kaydedildi."); if (view === "files") renderFiles(); if (view === "list") renderList();
}
const goodRec = r => r && typeof r === "object" && r.propertyId != null && typeof (r.report ?? {}) === "object";
/** Yedekten gelen liste ve kayıtları ekler. Telefondaki daha yeni kayıt hiçbir zaman ezilmez. */
async function importAll(list, photoOf, folk = []) {
  let added = 0, kept = 0, ph = 0, lost = 0;
  for (const x of folk) { const o = people.find(y => y.id === x.id); if (!o) people.push(x); else if ((x.at || "") > (o.at || "")) Object.assign(o, x); }
  if (folk.length) await S.kvSet("people", people);
  for (const { pack, records } of list) {
    const old = packs.find(x => x.id === pack.id); let use = pack;
    if (old) { use = { ...C.mergePackage(pack, old), name: old.name }; const have = new Set(old.properties.map(p => p.id)); use.properties.push(...pack.properties.filter(p => !have.has(p.id))); delete use.dropped; }
    await S.putPackage(use); if (old) packs[packs.indexOf(old)] = use; else packs.push(use);
    const now = await S.records(pack.id);
    for (const x of records) {
      const o = now.get(x.propertyId); if (o && (o.saha?.updatedAt || "") >= (x.saha?.updatedAt || "")) { kept++; continue; }
      const r = { ...x, report: x.report || {}, saha: { ...(x.saha || {}) }, signature: x.signature || "", history: Array.isArray(x.history) ? x.history : [], rev: o?.rev || 0 }, add = [], metas = [];
      r.rounds = structuredClone(x.rounds || []); if (r.saha.dating) r.saha.dating = structuredClone(r.saha.dating); const ids = new Map();
      for (const m of r.saha.photoMeta || []) { const buf = await photoOf(m); if (!buf) { lost++; continue; } const id = uuid(); ids.set(m.id, id); add.push({ id, buf, type: "image/jpeg" }); metas.push({ ...m, id }); ph++; }
      r.saha.photoMeta = metas;
      for (const old2 of C.photoIds({ saha: { dating: r.saha.dating }, rounds: r.rounds })) if (!ids.has(old2)) { const buf = await photoOf({ id: old2 }); if (!buf) { lost++; continue; } const id = uuid(); ids.set(old2, id); add.push({ id, buf, type: "image/jpeg" }); ph++; }
      for (const q of [r, ...r.rounds]) { if (q !== r) q.saha.photoMeta = (q.saha.photoMeta || []).filter(m => ids.has(m.id)).map(m => ({ ...m, id: ids.get(m.id) })); for (const m of q.saha.photoMeta) if (m.refId) m.refId = ids.get(m.refId) || ""; for (const d of q.saha.dating || []) if (d.photoId) d.photoId = ids.get(d.photoId) || ""; }
      await S.saveRecords(pack.id, [r], { add, remove: o ? C.photoIds(o) : [] }); added++;
    }
  }
  await loadAll(); await usePackage(list[0].pack.id);
  return `${added} kayıt ve ${ph} fotoğraf geri yüklendi.${kept ? ` ${kept} kayıt telefonda aynı veya daha yeni olduğu için değişmedi.` : ""}${lost ? ` ${lost} fotoğraf yedekte bulunamadı!` : ""}`;
}
async function restoreZip(z) {
  let j; try { j = JSON.parse(strFromU8(await z.get("yedek.json"))); } catch {}
  const fail = () => { throw Error("Yedek dosyası bozuk. Telefondaki veriler değişmedi."); };
  if (j?.app !== "METS_SAHA2_YEDEK" || !Array.isArray(j.packages) || !j.packages.length || !j.records) fail();
  for (const p of j.packages) if (!p?.id || !Array.isArray(p.properties) || !Array.isArray(j.records[p.id] || []) || !(j.records[p.id] || []).every(goodRec)) fail();
  const n = Object.values(j.records).flat().length;
  if (!await confirmBox("Yedek geri yüklensin mi?", `${C.fmtDate(j.at)} tarihli yedek: ${j.packages.length} liste, ${n} kayıt.${j.parts > 1 ? ` Bu, ${j.parts} parçanın ${j.part}. parçası; ötekileri de ayrıca ekleyin.` : ""}\n\nTelefondaki daha yeni kayıtlar korunur, hiçbir liste silinmez.`, "Geri yükle")) return;
  const t = await busy("Yedek geri yükleniyor…", () => importAll(j.packages.map(p => ({ pack: p, records: j.records[p.id] || [] })), async m => { const x = m.id ? await z.get(`foto/${m.id}`) : null; return x ? x.slice().buffer : null; }, Array.isArray(j.people) ? j.people.filter(x => x?.id) : []));
  await ask({ title: "Yedek yüklendi", text: t }); go("#/liste");
}
/** v0.19 / v0.20 cihaz yedeği */
async function restoreOld(x) {
  const s = x.state; if (!s?.package || !Array.isArray(s.package.properties) || typeof s.records !== "object") throw Error("Eski yedekte taşınmaz listesi bulunamadı.");
  const pack = C.readPackage({ app: "METS_SAHA_PAKETI", ...s.package }), map = new Map(), rows = Object.values(s.records).filter(r => goodRec(r) && (C.touched(r) || r.photos?.length || r.history?.length)).map(r => {
    const ph = (Array.isArray(r.photos) ? r.photos : []), m = r.saha?.photoMeta || [], metas = ph.map((u, i) => { const id = uuid(); map.set(id, u); return { type: m[i]?.type || "Diğer", at: m[i]?.at || "", gps: m[i]?.gps || null, heading: m[i]?.heading ?? null, quality: m[i]?.quality ?? null, id }; });
    const rep = Object.fromEntries(Object.entries(r.report || {}).filter(([k]) => !k.startsWith("leaflet-")));
    return { propertyId: String(r.propertyId), key: r.key, status: r.status === "completed" ? "completed" : "draft", report: rep, signature: r.signature || "", history: (r.history || []).map(C.normHistory).filter(Boolean), saha: { ...(r.saha || {}), updatedAt: r.saha?.updatedAt || r.saha?.completedAt || x.exportedAt || nowIso(), photoMeta: metas } };
  });
  if (!await confirmBox("Eski METS Saha yedeği aktarılsın mı?", `${pack.properties.length} taşınmaz, ${rows.length} kayıt, ${map.size} fotoğraf.\n\nTelefondaki diğer listelere dokunulmaz.`, "Aktar")) return;
  const t = await busy("Eski kayıtlar aktarılıyor…", () => importAll([{ pack, records: rows }], async m => { try { return await unData(map.get(m.id)).arrayBuffer(); } catch { return null; } }));
  await ask({ title: "Aktarma bitti", text: t }); go("#/liste");
}
async function deletePk(id) {
  const x = packs.find(q => q.id === id), rr = [...(recsBy.get(id) || new Map()).values()].filter(C.touched), un = rr.filter(C.isUnexported).length;
  if (!await confirmBox(`“${x.name}” silinsin mi?`, `${x.properties.length} taşınmaz, ${rr.length} tespit ve fotoğrafları telefondan silinir; geri alınamaz.${un ? `\n\nDİKKAT: ${un} tespit fotoğraflarıyla birlikte henüz dışarı alınmadı.` : ""}`, un ? "Aktarılmadan sil" : "Sil", "danger")) return;
  if (un && !await confirmBox("Son kez soruyorum", `${un} aktarılmamış tespit kalıcı olarak silinecek.`, "Evet, sil", "danger")) return;
  await S.deletePackage(id); packs = packs.filter(q => q !== x); recsBy.delete(id); const live = new Set(everyRec().flatMap(e => [e.r, ...(e.r.rounds || [])]).map(q => q.saha.personId)); people = people.filter(q => live.has(q.id)); await S.kvSet("people", people); // başka listede geçmeyen kişi bilgisi telefonda kalmasın
  if (pkg === x) await usePackage(packs[0]?.id); renderFiles(); toast("Liste silindi.");
}
function kmlList() { const a = pkg.properties.filter(p => !C.geometry(p).length).sort(byNo), b = pkg.properties.filter(C.kmlNeedsReview).sort(byNo), li = (P, f) => `<ul>${P.map(p => `<li>${esc([p.ilce, p.mahalle].filter(Boolean).join(", "))} <b>${esc(label(p))}</b>${f(p)}</li>`).join("")}</ul>`; ask({ title: "Parsel sınırları", html: `${b.length ? `<h3>Kontrol bekleyen ${b.length}</h3>${li(b, p => `<br>${esc(p.kml.message || "")}`)}` : ""}${a.length ? `<h3>Sınırı olmayan ${a.length}</h3>${li(a, () => "")}` : ""}`, buttons: [["", "Kapat"]] }); }

/* ---------- dokunuşlar ---------- */
const ACT = {
  place: () => pkg ? choosePlace() : go("#/dosya"), add: () => $("#anyFile").click(), more: () => { ui.shown += 120; renderRows(); },
  async sort(b) { ui.sort = pref("sort", b.dataset.v); gpsPos = null; ui.shown = 60; renderList(); if (ui.sort === "no") return stopGps(); startGps(); try { await needGps(); } catch {} renderRows(); },
  state: b => { ui.state = b.dataset.v; ui.shown = 60; renderList(); },
  routeMap: () => { mapRoute = true; mapFit = true; go("#/harita"); }, routeOff: () => { mapRoute = false; renderMap(); renderMapUi(); },
  async me() { follow = true; renderMapUi(); try { await needGps(); drawMe(); map.setView([gps.lat, gps.lon], Math.max(map.getZoom(), 17)); } catch (e) { follow = false; renderMapUi(); toast(e.message, 6000); } },
  async tiles() { const v = await ask({ title: "Harita görünümü", text: "Uydu ve yol haritası internet ister. Parsel sınırları internetsiz de görünür.", buttons: Object.entries(TILE).map(([k, t]) => [k, t[0], pref("tile") === k ? "main" : ""]) }); if (v) setTiles(v); },
  bulk: () => { sel = null; bulk = true; picked.clear(); restyle(); renderMapUi(); }, bulkOff: () => { bulk = false; picked.clear(); restyle(); renderMapUi(); }, bulkSave: saveBulk,
  drawUndo: () => { draw.pts.pop(); drawDraft(); renderCard(); }, drawCancel: () => endDraw(false), drawDone: () => endDraw(true),
  back: () => history.length > 1 ? history.back() : go("#/liste"), reopen, complete: completeRecord,
  opt(b) {
    if (locked()) return; const { name, v } = b.dataset, r = cur.r, on = b.getAttribute("aria-pressed") !== "true";
    if (name === "claim") { const a = new Set(r.saha.claims || []); on ? a.add(v) : a.delete(v); r.saha.claims = [...a]; b.setAttribute("aria-pressed", on); if (on) { const k = C.CLAIMS[v]; r.saha.officeTasks = [...new Set([...(r.saha.officeTasks || []), k])]; $(`.opt[data-name="task"][data-v="${k}"]`)?.setAttribute("aria-pressed", true); toast(`Büro işlerine eklendi: ${k}`); } return touch(); }
    if (["basis", "contract", "share", "building"].includes(name)) { if (name === "basis") r.saha.startBasis = on ? v : ""; else r.saha.rights = { ...(r.saha.rights || {}), [name]: on ? v : "" }; $$(`[data-name="${name}"]`, $("#v-rec")).forEach(x => x.setAttribute("aria-pressed", on && x === b)); touch(); return renderOcc(); }
    if (name === "note" || name === "task") { const k = name === "note" ? "fieldNoteTags" : "officeTasks", a = new Set(r.saha[k] || []); on ? a.add(v) : a.delete(v); r.saha[k] = [...a]; b.setAttribute("aria-pressed", on); }
    else { const arr = name !== "imzaDurumu"; r.report[name] = on ? (arr ? [v] : v) : (arr ? [] : ""); $$(`[data-name="${name}"]`, $("#v-rec")).forEach(x => x.setAttribute("aria-pressed", on && x === b)); }
    touch(); renderOcc(); renderSign();
  },
  async gps() { try { const g = await goodGps(cur.p); if (!g) return; cur.r.saha.gps = { ...g }; touch(); renderPlace(); toast(`Konum kaydedildi (±${Math.round(g.accuracy)} m).`); } catch (e) { toast(e.message, 6000); } },
  async entry() { try { const g = await goodGps({ ...cur.p, geometry: [] }); if (!g) return; const d = C.geometry(cur.p).length ? C.distanceToParcel([g.lon, g.lat], C.geometry(cur.p), C.parcelHoles(cur.p)) : 0; if (d > 250 && !await confirmBox("Parselden uzaktasınız", `Giriş noktası parsele ${C.fmtDist(d)} uzakta olacak.`, "Yine de kaydet")) return; cur.r.saha.entryPoint = { lat: g.lat, lon: g.lon, accuracy: g.accuracy, at: g.at }; touch(); toast("Giriş noktası kaydedildi; yol tarifi buraya götürür."); } catch (e) { toast(e.message, 6000); } },
  round: startRound, roundUndo: cancelRound, same: sameAsBefore, past: openPast, addDate: () => addDating(), delDate: b => delDating(b.dataset.id), pickWho: pickPerson, unkWho: unknownPerson, person: b => personCard(b.dataset.id), sugWho: b => applyPerson(people.find(x => x.id === b.dataset.id)),
  idCheckOther() { if (!cur || locked()) return; const r = cur.r; r.report.kullaniciKimlik = ""; r.report.kullaniciAdres = ""; delete r.saha.personId; delete r.saha.personDesc; delete r.saha.idCheck; delete r.saha.idCheckPid; cur.prevPerson = null; cur.lastAdi = C.str(r.report.kullaniciAdi); cur.lastPid = ""; const kid = $('[name="kullaniciKimlik"]', $("#v-rec")), adr = $('[name="kullaniciAdres"]', $("#v-rec")); if (kid) { kid.value = ""; kid.readOnly = false; } if (adr) adr.value = ""; touch(); renderWho(); renderOcc(); renderSign(); },
  idCheckSame() {
    if (!cur || locked()) return;
    const r = cur.r, kid = C.str(r.report.kullaniciKimlik).replace(/\s/g, "");
    const oldPid = r.saha.idCheckPid || (kid ? people.find(q => q.kimlik && C.str(q.kimlik) === kid)?.id : "") || "";
    if (oldPid && people.some(q => q.id === oldPid)) {
      const card = people.find(q => q.id === oldPid);
      r.saha.personId = card.id; r.saha.personDesc = card.desc || ""; cur.lastPid = card.id;
    }
    delete r.saha.idCheck; delete r.saha.idCheckPid;
    cur.prevPerson = null; cur.lastAdi = C.str(r.report.kullaniciAdi);
    touch(); renderWho(); renderOcc();
  }, rephoto: b => rephoto(b.dataset.id), takip: b => editTakip(b.dataset.pk, b.dataset.id, b.dataset.rd), ics: outIcs, leave: leaveVillage, placeWord: outPlaceWord, batch: () => $("#batchFile").click(), addContracts: () => { if (!pkg) return ask({ title: "Önce taşınmaz listesi ekleyin", text: "Sözleşmeler listedeki parsellerle eşleştirilir." }); $("#contractFile").click(); }, word: b => outWord(b.dataset.id), wordRec: () => outWordRecord(), openRec: async b => { if (b.dataset.pk !== pkg?.id) await usePackage(b.dataset.pk); $("#dlg").open && $("#dlg").close(); go(`#/t/${encodeURIComponent(b.dataset.id)}`); },
  onMap: () => { sel = cur.p.id; bulk = false; const g = C.geometry(cur.p); mapFit = false; if (!place().includes(cur.p)) { ui.ilce = cur.p.ilce || ""; ui.mah = cur.p.mahalle || ""; } fitTo = [g, [60, 120], 19]; go("#/harita"); },
  async kmlOk() { if (!await confirmBox("Parsel sınırı doğru mu?", `${cur.p.kml.message || ""}\n\nHaritada kontrol ettiyseniz onaylayın.`, "Sınır doğru")) return; cur.p.kml = { ...cur.p.kml, status: "matched", message: "Sahada elle onaylandı", confirmedAt: nowIso(), mobileAddedAt: cur.p.kml.mobileAddedAt || nowIso() }; await S.putPackage(pkg); renderPlace(); },
  async draw() { await flush(); startDraw(cur.p); }, oneKml: () => $("#kmlFile").click(),
  async camera() { cur.ref = null; await flush().catch(() => {}); $("#camFile").click(); }, async gallery() { await flush().catch(() => {}); $("#galFile").click(); },
  delPhoto: b => removePhoto(b.dataset.id), zoom: b => ask({ title: b.alt, html: `<img class="zoom" src="${b.src}" alt="">`, buttons: [["", "Kapat"]] }),
  sign: signature, async signClear() { if (await confirmBox("İmza silinsin mi?", "", "Sil", "danger")) { cur.r.signature = ""; delete cur.r.saha.signedText; delete cur.r.saha.signedAt; touch(); renderSign(); } },
  outMets, outXlsx: () => outExcel(false), outZip: () => outExcel(true), backup, usePk: async b => { await usePackage(b.dataset.id); go("#/liste"); }, delPk: b => deletePk(b.dataset.id), kmlList,
  template: () => deliver("Tasinmaz_Listesi_Sablonu.xlsx", new Blob([writeXlsx("Taşınmazlar", FIELDS.map(([, t]) => ({ title: t, width: 18 })), [["Erzurum", "Örnek ilçe", "Örnek mahalle", "101", "3", 9440, "Tarla", "12345678"]])], { type: XLSX })),
  reload: () => { waiting ? waiting.postMessage("guncelle") : location.reload(); },
  async checkUpd() {
    if (waiting) { waiting.postMessage("guncelle"); return; }
    if (!("serviceWorker" in navigator)) return toast(`Yüklü sürüm: v${C.VERSION}`);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) return toast(`Yüklü sürüm: v${C.VERSION}`);
      await reg.update();
      toast(waiting || reg.waiting ? "Yeni sürüm hazır, üstteki çubuktan yenileyin." : reg.installing ? "Yeni sürüm indiriliyor…" : `Güncel sürüm çalışıyor (v${C.VERSION}).`, 4000);
    } catch { toast(`Çevrimdışı veya kontrol edilemedi (v${C.VERSION}).`, 4000); }
  },
  toggleSun: b => { const on = document.body.classList.toggle("sun"); pref("sun", on); b.setAttribute("aria-pressed", on); },
  toggleId: () => { if (!cur) return; showIdFull = !showIdFull; const inp = $('[name="kullaniciKimlik"]', $("#v-rec")), btn = $(".id-eye", $("#v-rec")); if (inp) { inp.value = showIdFull ? C.str(cur.r.report.kullaniciKimlik) : C.maskId(cur.r.report.kullaniciKimlik); inp.readOnly = !showIdFull && !!C.str(cur.r.report.kullaniciKimlik); } if (btn) btn.textContent = showIdFull ? "Gizle" : "Göster"; }
};
document.addEventListener("click", e => { const b = e.target.closest("[data-act]"); if (!b || b.disabled) return; Promise.resolve().then(() => ACT[b.dataset.act](b)).catch(err => { console.error(err); if ($("#alarm").hidden) toast(err.message || "İşlem yapılamadı", 5000); }); });
document.addEventListener("input", e => {
  const t = e.target;
  if (t.id === "q") { ui.q = t.value; ui.shown = 60; renderRows(); return; }
  if (!cur || !t.closest("#v-rec")) return;
  if (t.id === "ptype") { cur.ptype = t.value; return; }
  if (locked()) return; const r = cur.r;
  if (t.name) {
    if (t.name === "kullaniciKimlik" && t.value.includes("*")) return;
    if (t.name === "kullaniciKimlik") delete r.saha.idCheck; delete r.saha.idCheckPid;
    if (t.name === "kullaniciAdi") {
      if (!cur.prevPerson && r.saha.personId) {
        const card = people.find(q => q.id === r.saha.personId);
        cur.prevPerson = { id: r.saha.personId, name: C.str(r.report.kullaniciAdi), kimlik: C.str(r.report.kullaniciKimlik), adres: C.str(r.report.kullaniciAdres), desc: r.saha.personDesc || card?.desc || "" };
      }
      r.report.kullaniciAdi = t.value;
      const pv = cur.prevPerson;
      if (pv && C.str(t.value) === pv.name) {
        r.saha.personId = pv.id; r.saha.personDesc = pv.desc; delete r.saha.idCheck; delete r.saha.idCheckPid;
      } else {
        delete r.saha.personId; delete r.saha.personDesc;
        if (pv && (pv.kimlik || pv.adres)) { r.saha.idCheck = pv.name; r.saha.idCheckPid = pv.id; }
      }
      renderWho();
    } else {
      r.report[t.name] = t.value;
    }
    touch(); renderOcc(); if (t.name === "baslangicTarihi") renderDating(); if (r.signature) renderSign();
  }
  else if (t.id === "hazinePayi") { r.saha.hazinePayi = t.value; touch(); renderOcc(); }
  else if (t.id === "statement" || t.id === "takdirBilgi") { r.saha[t.id] = t.value; touch(); }
  else if (t.id === "fnote") { r.saha.fieldNote = t.value; touch(); }
  else if (t.id === "rev") { r.saha.revisit = t.checked ? { required: true, reason: C.REVISIT_REASONS[0], at: nowIso() } : { required: false, reason: "" }; touch(); renderRevisit(); }
  else if (t.id === "revReason") { r.saha.revisit.reason = t.value; touch(); }
});
const onFiles = (id, f) => $(id).addEventListener("change", e => { const a = [...e.target.files]; e.target.value = ""; if (a.length) f(a).catch(x => { console.error(x); toast(x.message, 5000); }); });
onFiles("#anyFile", addFiles);
onFiles("#camFile", a => { const m = cur?.ref; if (cur) cur.ref = null; return addPhotos(a, true, m); });
onFiles("#galFile", a => addPhotos(a, false));
document.addEventListener("change", async e => {
  const t = e.target;
  if (!cur || !t.closest("#v-rec") || locked() || t.name !== "kullaniciAdi") return;
  const c = cur, r = c.r, pv = c.prevPerson, newName = C.str(t.value);
  if (!pv) { c.lastAdi = newName; return; }
  if (newName === pv.name) {
    r.saha.personId = pv.id; r.saha.personDesc = pv.desc; delete r.saha.idCheck; delete r.saha.idCheckPid;
    c.lastAdi = pv.name; c.lastPid = pv.id; c.prevPerson = null;
    touch(); renderWho(); renderOcc(); return;
  }
  const hasInfo = !!(pv.kimlik || pv.adres || C.str(r.report.kullaniciKimlik) || C.str(r.report.kullaniciAdres));
  if (!hasInfo) {
    delete r.saha.idCheck; delete r.saha.idCheckPid; c.lastAdi = newName; c.lastPid = ""; c.prevPerson = null;
    touch(); renderWho(); renderOcc(); return;
  }
  const v = await ask({
    title: "Ad değişti",
    text: `Önceki ad: “${pv.name || "—"}”\nYeni ad: “${newName || "—"}”\n\nBu kayıt başka bir kişiye mi ait, yoksa aynı kişinin yazım düzeltmesi mi?`,
    buttons: [["other", "Başka biri", "main"], ["same", "Aynı kişi, yazım düzeltmesi"], ["", "Vazgeç"]]
  });
  if (cur !== c) return;
  const kid = $('[name="kullaniciKimlik"]', $("#v-rec")), adr = $('[name="kullaniciAdres"]', $("#v-rec"));
  if (v === "other") {
    r.report.kullaniciKimlik = ""; r.report.kullaniciAdres = "";
    delete r.saha.personId; delete r.saha.personDesc; delete r.saha.idCheck; delete r.saha.idCheckPid;
    c.lastAdi = newName; c.lastPid = "";
    if (kid) { kid.value = ""; kid.readOnly = false; }
    if (adr) adr.value = "";
    touch(); renderWho(); renderOcc(); renderSign();
  } else if (v === "same") {
    r.saha.personId = pv.id; r.saha.personDesc = pv.desc; delete r.saha.idCheck; delete r.saha.idCheckPid;
    c.lastAdi = newName; c.lastPid = pv.id;
    touch(); renderWho(); renderOcc();
  } else {
    r.report.kullaniciAdi = pv.name; r.report.kullaniciKimlik = pv.kimlik; r.report.kullaniciAdres = pv.adres;
    r.saha.personId = pv.id; r.saha.personDesc = pv.desc; delete r.saha.idCheck; delete r.saha.idCheckPid;
    t.value = pv.name;
    if (kid) { kid.value = showIdFull || !pv.kimlik ? pv.kimlik : C.maskId(pv.kimlik); kid.readOnly = !showIdFull && !!pv.kimlik; }
    if (adr) adr.value = pv.adres;
    c.lastAdi = pv.name; c.lastPid = pv.id;
    touch(); renderWho(); renderOcc(); renderSign();
  }
  c.prevPerson = null;
});
onFiles("#batchFile", addBatch);
onFiles("#contractFile", a => addContractsFile(a[0]));
onFiles("#kmlFile", async a => { const p = cur?.p; if (p) await addKml(await Promise.all(a.map(async f => [f.name, await f.text()])), p); });
addEventListener("hashchange", () => route().catch(console.error));
addEventListener("pagehide", onHide);
document.addEventListener("visibilitychange", () => { if (document.hidden) { onHide(); stopGps(); } else if (gpsWanted() && pref("gps")) startGps(); });
addEventListener("error", e => toast(`Beklenmeyen hata: ${e.message}`, 6000));
addEventListener("unhandledrejection", e => { if ($("#alarm").hidden) toast(`Beklenmeyen hata: ${e.reason?.message || e.reason}`, 6000); });

/* ---------- açılış ---------- */
let waiting = null;
async function offline() {
  if (!("serviceWorker" in navigator)) return;
  const had = !!navigator.serviceWorker.controller, reg = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
  const ready = w => { waiting = w; let b = $("#upd"); if (!b) { b = document.createElement("div"); b.id = "upd"; document.body.append(b); } b.innerHTML = '<span>Yeni sürüm hazır.</span><button data-act="reload">Yenile</button>'; };
  if (reg.waiting && had) ready(reg.waiting);
  reg.addEventListener("updatefound", () => { const w = reg.installing; w?.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) ready(w); }); });
  let once = false; navigator.serviceWorker.addEventListener("controllerchange", () => { if (had && !once) { once = true; location.reload(); } });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
}
async function boot() {
  try { await S.openStore(); packs = await S.packages(); await recover().catch(console.error); people = (await S.kvGet("people")) || []; await loadAll(); const id = pref("pkg"); await usePackage(packs.some(x => x.id === id) ? id : packs[0]?.id); }
  catch (e) { console.error(e); alarm(`Telefondaki veri deposu açılamadı. ${e.message} Uygulamayı kapatıp yeniden açın.`, false); return; }
  await route(); offline().catch(console.error);
}
boot();
