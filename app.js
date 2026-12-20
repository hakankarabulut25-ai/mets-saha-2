// METS Saha 2 — ekranlar
import * as C from "./core.js";
import * as S from "./store.js";
import { readXlsx, writeXlsx, guessColumns, rowsToProperties, FIELDS } from "./excel.js";
import { Zip, ZipPassThrough, unzipSync, strToU8, strFromU8 } from "./fflate.js";

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const pref = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem("saha2-" + k)); localStorage.setItem("saha2-" + k, JSON.stringify(v)); } catch {} return v; };
const uuid = () => crypto.randomUUID?.() || [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
const nowIso = () => new Date().toISOString();

let packs = [], pkg = null, recs = new Map(), cur = null; // cur: açık tespit {p, r, base, dirty}
const ui = { sort: pref("sort") || "no", state: "all", q: "", ilce: "", mah: "", shown: 60 };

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
async function needGps(ms = 15000) {
  startGps();
  for (let t = 0; t < ms && !freshGps() && !gpsErr; t += 200) await new Promise(r => setTimeout(r, 200));
  if (!freshGps()) throw Error(gpsErr || "Konum alınamadı; açık alanda yeniden deneyin.");
  return gps;
}
const gpsWanted = () => !document.hidden && pkg && (view === "map" || view === "rec" || (view === "list" && ui.sort !== "no"));
let gpsAt = 0, gpsPos = null;
function onGps() {
  if (view === "map") drawMe();
  if (view === "rec") renderPlace();
  if (view === "list" && ui.sort !== "no" && gps) { const far = !gpsPos || C.distance(gpsPos, here()) > 15; if (far && Date.now() - gpsAt > 4000) { gpsAt = Date.now(); gpsPos = here(); renderRows(); } }
}

/* ---------- veri ---------- */
const recOf = p => recs.get(p.id);
const place = () => pkg ? pkg.properties.filter(p => (!ui.ilce || p.ilce === ui.ilce) && (!ui.mah || p.mahalle === ui.mah)) : [];
const label = p => `${p.ada || "—"} / ${p.parsel || "—"}`;
const placeText = () => [ui.ilce, ui.mah].filter(Boolean).join(" · ") || "Bütün taşınmazlar";
async function usePackage(id) {
  pkg = packs.find(x => x.id === id) || null;
  recs = pkg ? await S.records(pkg.id) : new Map();
  pref("pkg", pkg?.id || "");
  const f = pref("place-" + pkg?.id) || {}, P = pkg?.properties || [];
  ui.ilce = P.some(p => p.ilce === f.ilce) ? f.ilce : "";
  ui.mah = P.some(p => p.mahalle === f.mah && p.ilce === (ui.ilce || p.ilce)) ? f.mah : "";
  ui.state = "all"; ui.q = ""; ui.shown = 60; picked.clear(); mapFit = true; filesDot();
}
async function store(list, opt) {
  try { await S.saveRecords(pkg.id, list, opt); alarmOff(); }
  catch (e) { alarm(/quota|space|large/i.test(`${e.name} ${e.message}`) ? "Telefonda yer kalmamış olabilir. Uygulamayı kapatmadan yedek alın." : `${e.message} Uygulamayı kapatmadan yedek alın.`); throw e; }
  for (const r of list) recs.set(r.propertyId, r);
  filesDot();
}
function filesDot() { $("#filesDot").hidden = ![...recs.values()].some(C.isUnexported); }

/* ---------- sayfalar ---------- */
let view = "";
const ROUTES = { liste: "list", harita: "map", dosya: "files", t: "rec" };
async function route() {
  const [, name, id] = location.hash.split("/"), next = ROUTES[name] || (pkg ? "list" : "files");
  if (view === "rec" && cur) await leaveRecord();
  if (next === "rec") { const p = pkg?.properties.find(x => x.id === decodeURIComponent(id || "")); if (!p) { location.replace("#/liste"); return; } openRecord(p); }
  if (view === "list") ui.scroll = scrollY;
  if (draw && next !== "map") { draw = null; draft?.remove(); draft = null; mapFit = true; }
  view = next; document.body.classList.toggle("drawing", !!draw);
  for (const v of ["list", "map", "files", "rec"]) $(`#v-${v}`).hidden = v !== view;
  document.body.dataset.view = view;
  $$("#tabs a").forEach(a => a.toggleAttribute("aria-current", a.dataset.tab === view));
  if (view === "list") { renderList(); scrollTo(0, ui.scroll || 0); } else scrollTo(0, 0);
  if (view === "map") showMap();
  if (view === "files") renderFiles();
  if (gpsWanted() && pref("gps")) startGps(); else if (!gpsWanted()) stopGps();
}
const swap = h => location.replace(h); // geçmişte iz bırakmadan ekran değiştirir
const go = h => { if (location.hash === h) route(); else location.hash = h; };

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
    <p class="prog-t"><b>${n.done}</b> / ${P.length} tamamlandı</p></header>
    <div class="tools"><input id="q" type="search" inputmode="search" placeholder="Ada, parsel veya mahalle ara" value="${esc(ui.q)}" aria-label="Ara" autocomplete="off">
    <div class="seg" role="group" aria-label="Sıralama">${[["no", "Ada / parsel"], ["near", "En yakın"], ["route", "Rota"]].map(([k, t]) => `<button data-act="sort" data-v="${k}" aria-pressed="${ui.sort === k}">${t}</button>`).join("")}</div>
    <div class="chips" role="group" aria-label="Durum">${[["all", "Hepsi", P.length], ["todo", "Yapılmadı", n.todo], ["draft", "Taslak", n.draft], ["revisit", "Tekrar", n.revisit], ["done", "Tamam", n.done]].map(([k, t, c]) => `<button data-act="state" data-v="${k}" aria-pressed="${ui.state === k}">${k === "all" ? "" : `<i class="dot ${k}"></i>`}${t} <em>${c}</em></button>`).join("")}</div></div>
    <div id="rows"></div>`;
  renderRows();
}
const byNo = (a, b) => String(a.ilce).localeCompare(String(b.ilce), "tr") || String(a.mahalle).localeCompare(String(b.mahalle), "tr") || String(a.ada).localeCompare(String(b.ada), "tr", { numeric: true }) || String(a.parsel).localeCompare(String(b.parsel), "tr", { numeric: true });
const openWork = p => C.stateOf(recOf(p)) !== "done";
function listRows() {
  const q = C.upper(ui.q).replace(/\s*\/\s*/g, "/");
  const P = place().filter(p => (ui.state === "all" || C.stateOf(recOf(p)) === ui.state) && (!q || C.upper(`${p.ada}/${p.parsel} ${p.mahalle} ${p.ilce} ${p.tasinmazNo || ""} ${p.zeminId || ""}`).includes(q)));
  const me = here();
  if (ui.sort === "no" || !me) return { rows: P.sort(byNo).map(p => ({ p })), note: ui.sort === "no" ? "" : gpsErr || "Konum bekleniyor…" };
  const X = P.filter(p => openWork(p) || ui.state === "done"), geo = X.filter(p => C.geometry(p).length), no = X.length - geo.length;
  const tail = no ? ` ${no} parselin sınırı (KML) olmadığı için bu sırada yok.` : "";
  if (ui.sort === "near") return { rows: geo.map(p => ({ p, d: C.distanceToParcel(me, C.geometry(p)) })).sort((a, b) => a.d - b.d), note: `Bitmemiş parseller, size uzaklığına göre.${tail}` };
  const items = geo.map(p => ({ p, at: C.navTarget(p, recOf(p)), d: C.distanceToParcel(me, C.geometry(p)) })).sort((a, b) => a.d - b.d).slice(0, 60);
  const R = C.planRoute(me, items), sum = R.reduce((a, x) => a + x.leg, 0);
  return { rows: R.map((x, i) => ({ p: x.p, d: x.leg, n: i + 1 })), note: R.length ? `${R.length} durak, kuş uçuşu toplam ${C.fmtDist(sum)}. Mesafeler bir önceki duraktandır.${tail}` : `Rota için sınırı olan bitmemiş parsel yok.${tail}`, map: R.length > 0 };
}
function renderRows() {
  const box = $("#rows"); if (!box) return;
  const { rows, note, map } = listRows(), many = !ui.mah;
  box.innerHTML = (note ? `<p class="note">${esc(note)}${map ? ' <button class="link" data-act="routeMap">Haritada göster</button>' : ""}</p>` : "") + (rows.length ? rows.slice(0, ui.shown).map(({ p, d, n }) => {
    const r = recOf(p), st = C.stateOf(r), g = C.geometry(p).length, res = C.str(r?.report?.tespitSonucu);
    return `<a class="row" href="#/t/${encodeURIComponent(p.id)}">${n ? `<span class="stop">${n}</span>` : shape(p, st)}<span class="row-m"><b>${esc(label(p))}</b><span>${esc([many && p.mahalle, p.yuzolcumu && `${p.yuzolcumu} m²`, p.cinsi].filter(Boolean).join(" · "))}</span>${st !== "todo" && res ? `<span class="res">${esc(res)}</span>` : ""}</span><span class="row-r"><span class="st ${st}">${C.STATE_TEXT[st]}</span>${d != null ? `<b>${C.fmtDist(d) || "0 m"}</b>` : !g ? "<small>KML yok</small>" : C.kmlNeedsReview(p) ? "<small>KML kontrol</small>" : ""}</span></a>`;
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
  map.invalidateSize(); renderMap(); renderMapUi(); drawMe();
}
function layerStyle(p) {
  const r = recOf(p), st = C.stateOf(r), on = picked.has(p.id) || sel === p.id, no = bulk && blocked(p);
  return { color: on ? "#ffffff" : COLOR[st], weight: on ? 5 : 3, fillColor: picked.has(p.id) ? "#ffffff" : COLOR[st], fillOpacity: picked.has(p.id) ? .5 : st === "done" ? .4 : .18, dashArray: no || C.kmlNeedsReview(p) ? "6 6" : null, opacity: no ? .6 : 1, interactive: !draw };
}
function renderMap() {
  for (const l of layers.values()) l.remove(); layers.clear(); labels.clearLayers(); routeLine?.remove(); routeLine = null;
  const P = place().filter(p => C.geometry(p).length), fit = [];
  for (const p of P) {
    const g = C.geometry(p), l = L.polygon(g.map(ll), layerStyle(p)).addTo(map); fit.push(...g.map(ll));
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
  $("#mapTop").innerHTML = draw ? `<div class="mbar"><b>${esc(label(draw.p))} · işgal alanı</b><span>Köşelere sırayla dokunun.</span></div>` : bulk ? `<div class="mbar"><b>Toplu “Boş” kaydı</b><span>Boş olduğunu gördüğünüz parsellere dokunun. Kesik çizgililer seçilemez: eski işgal bilgisi var.</span></div>` : `<button class="place" data-act="place"><span>${esc(pkg?.name || "")}</span><b>${esc(pkg ? placeText() : "Liste eklenmedi")}</b></button>${none ? '<p class="mnote">Bu seçimde sınırı (KML) olan parsel yok. Dosyalar bölümünden KML ekleyin.</p>' : ""}${mapRoute ? '<button class="mchip" data-act="routeOff">Rotayı kapat</button>' : ""}`;
  $("#mapSide").innerHTML = `<button data-act="me" aria-pressed="${follow}" aria-label="Konumumu göster"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg></button><button data-act="tiles" aria-label="Harita görünümü"><svg viewBox="0 0 24 24"><path d="M12 4l9 5-9 5-9-5zM3 14l9 5 9-5"/></svg></button>${draw || bulk || !pkg ? "" : '<button data-act="bulk" aria-label="Toplu boş kaydı"><svg viewBox="0 0 24 24"><path d="M4 4h16v16H4zM8 12l3 3 5-6"/></svg></button>'}`;
  renderCard();
}
function select(id) { if (bulk || sel === id) return; sel = id; restyle(); renderCard(); }
function renderCard() {
  const c = $("#mapCard");
  if (draw) {
    const k = C.checkDrawing(draw.pts, C.geometry(draw.p));
    c.innerHTML = `<div class="card"><p class="big">${draw.pts.length < 3 ? `${draw.pts.length} köşe` : `${C.fmtArea(k.area)} m²${k.percent != null ? ` <small>parselin %${k.percent.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}</small>` : ""}`}</p><p class="${draw.pts.length > 2 && k.problem ? "bad" : "dim"}">${esc(k.problem || "Yaklaşık ölçümdür, kadastro ölçümü yerine geçmez.")}</p><div class="btns"><button data-act="drawUndo" ${draw.pts.length ? "" : "disabled"}>Geri al</button><button data-act="drawCancel">Vazgeç</button><button class="main" data-act="drawDone" ${k.problem ? "disabled" : ""}>Alanı kaydet</button></div></div>`;
    return;
  }
  if (bulk) { c.innerHTML = `<div class="card"><p class="big">${picked.size} parsel seçili</p><div class="btns"><button data-act="bulkOff">Vazgeç</button><button class="main" data-act="bulkSave" ${picked.size ? "" : "disabled"}>Boş olarak kaydet</button></div></div>`; return; }
  const p = sel && pkg?.properties.find(x => x.id === sel);
  if (!p) { c.innerHTML = ""; return; }
  const r = recOf(p), st = C.stateOf(r), d = here() ? C.distanceToParcel(here(), C.geometry(p)) : null;
  c.innerHTML = `<div class="card"><div class="card-h"><p class="big">${esc(label(p))}</p><span class="st ${st}">${C.STATE_TEXT[st]}</span></div><p class="dim">${esc([p.mahalle, p.yuzolcumu && `${p.yuzolcumu} m²`, p.cinsi].filter(Boolean).join(" · "))}</p>${d != null ? `<p>${d === 0 ? "Parselin içindesiniz" : `Sınırına ${C.fmtDist(d)}`}</p>` : ""}<div class="btns"><a class="btn" target="_blank" rel="noopener" href="${C.navUrl(C.navTarget(p, r, here()), iOS)}">Yol tarifi</a><a class="btn main" href="#/t/${encodeURIComponent(p.id)}">${st === "todo" ? "Tespite başla" : "Tespiti aç"}</a></div></div>`;
}
/* toplu boş */
const blocked = p => C.stateOf(recOf(p)) !== "done" && C.hasOccupant(p, recOf(p));
function pick(p) {
  if (recOf(p)?.status === "completed") return toast(`${label(p)} zaten tamamlanmış.`);
  if (blocked(p)) return toast(`${label(p)}: eski işgal bilgisi var, tek tek açıp tespit edin.`);
  picked.has(p.id) ? picked.delete(p.id) : picked.add(p.id);
  layers.get(p.id).setStyle(layerStyle(p)); renderCard();
}
async function saveBulk() {
  const P = pkg.properties.filter(p => picked.has(p.id) && !blocked(p) && recOf(p)?.status !== "completed"), dr = P.filter(p => C.touched(recOf(p))).length;
  if (!P.length) return;
  if (!await confirmBox(`${P.length} parsel “Boş” kaydedilsin mi?`, `${P.slice(0, 12).map(label).join(", ")}${P.length > 12 ? ` ve ${P.length - 12} parsel daha` : ""}\n\nHepsi “Boş-kullanılmıyor” sonucuyla tamamlanacak.${dr ? ` ${dr} taslaktaki açıklama, not, fotoğraf ve imza korunur.` : ""}`, "Boş olarak kaydet")) return;
  const at = nowIso(), list = P.map(p => {
    const r = structuredClone(recOf(p) || C.newRecord(p));
    r.report = { ...r.report, tespitSonucu: ["Boş-kullanılmıyor"] }; r.status = "completed";
    Object.assign(r.saha, { updatedAt: at, completedAt: at, bulkAction: "Boş-kullanılmıyor", bulkActionAt: at, bulkSource: "map-selection", revisit: { required: false, reason: "" } });
    C.pushHistory(r, C.snapshot(r, "METS Saha · Toplu işlem"));
    return r;
  });
  await store(list);
  bulk = false; picked.clear(); restyle(); renderMapUi(); toast(`${P.length} parsel “Boş” olarak tamamlandı.`);
}
/* işgal çizimi */
function startDraw(p) { draw = { p, pts: C.drawing(cur.r) }; sel = null; bulk = false; mapRoute = false; mapFit = false; const back = p.id; draw.back = back; swap("#/harita"); setTimeout(() => { map.fitBounds(L.latLngBounds(C.geometry(p).map(ll)), { padding: [50, 130], maxZoom: 20, animate: false }); renderMap(); renderMapUi(); }, 60); }
let draft = null;
function drawDraft() {
  draft?.remove(); const g = draw.pts.map(ll);
  draft = L.layerGroup([g.length > 2 ? L.polygon(g, { pane: "draw", color: "#ff3b30", weight: 3, fillOpacity: .3, interactive: false }) : L.polyline(g, { pane: "draw", color: "#ff3b30", weight: 3, interactive: false }), ...g.map(q => L.marker(q, { interactive: false, icon: L.divIcon({ className: "corner", iconSize: [16, 16] }) }))]).addTo(map);
}
function addCorner(q) {
  let pt = [q.lng, q.lat]; const g = C.geometry(draw.p);
  if (!C.inside(pt, g)) { // sınırın birkaç parmak dışına dokunulduysa sınıra oturt
    const n = C.nearestBorder(pt, g), px = map.latLngToLayerPoint(q).distanceTo(map.latLngToLayerPoint(ll(n.p)));
    if (px > 24) return toast("Parselin dışına dokundunuz."); pt = n.p;
  }
  draw.pts.push(pt); drawDraft(); renderCard();
}
async function endDraw(save) {
  const d = draw; draw = null; draft?.remove(); draft = null; mapFit = true;
  if (save) {
    const p = d.p, k = C.checkDrawing(d.pts, C.geometry(p)), r = structuredClone(recOf(p) || C.newRecord(p)), at = nowIso();
    Object.assign(r.saha, { updatedAt: at, occupationGeometry: d.pts, occupationAreaM2: +k.area.toFixed(2), occupationPercent: +k.percent.toFixed(2), parcelKmlAreaM2: +k.total.toFixed(2), occupationMeasuredAt: at, occupationMethod: "map-draw-approx", occupationAreaSynced: true });
    r.report.kullanimAlani = k.area.toLocaleString("tr-TR", { maximumFractionDigits: 1, useGrouping: false });
    await store([r]); toast(`İşgal alanı ${C.fmtArea(k.area)} m² olarak kaydedildi.`);
  }
  swap(`#/t/${encodeURIComponent(d.back)}`);
}

/* ---------- Tespit ---------- */
let urls = [], saveT = null;
const locked = () => cur?.r.status === "completed";
function openRecord(p) {
  const r = structuredClone(recOf(p) || C.newRecord(p));
  cur = { p, r, base: structuredClone(r), dirty: false };
  renderRecord();
}
const opt = (name, v, on) => `<button type="button" class="opt" data-act="opt" data-name="${name}" data-v="${esc(v)}" aria-pressed="${on}">${esc(v)}</button>`;
function renderRecord() {
  const { p, r } = cur, rep = r.report, L_ = locked(), st = C.stateOf(r), dis = L_ ? "disabled" : "";
  const f = (k, t, a = "") => `<label>${t}<input name="${k}" value="${esc(C.str(rep[k]))}" ${a} ${dis} autocomplete="off"></label>`;
  const s = r.saha, notes = s.fieldNoteTags || [], tasks = s.officeTasks || [], more = notes.length || tasks.length || s.fieldNote, dup = pkg.properties.filter(x => x !== p && x.ilce === p.ilce && x.mahalle === p.mahalle && x.ada === p.ada && x.parsel === p.parsel).length;
  $("#v-rec").innerHTML = `<header class="rec-top"><button class="back" data-act="back" aria-label="Geri"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><div><h1>${esc(label(p))}</h1><p>${esc([p.mahalle, p.ilce].filter(Boolean).join(", "))}</p></div><span id="recSt" class="st ${st}">${C.STATE_TEXT[st]}</span></header>
  ${L_ ? `<div class="lock"><b>Bu tespit tamamlandı</b><span>${C.fmtDate(s.completedAt)}. Değiştirmek için düzeltmeye açın; şimdiki hali geçmişte kalır.</span><button data-act="reopen">Düzeltmeye aç</button></div>` : ""}
  <section class="sec"><p class="meta">${esc([p.yuzolcumu && `${p.yuzolcumu} m²`, p.cinsi, (p.tasinmazNo || p.zeminId) && `Taşınmaz no ${p.tasinmazNo || p.zeminId}`].filter(Boolean).join(" · "))}${dup ? `<br><b>Aynı ada/parselde ${dup + 1} kayıt var; taşınmaz numarasına bakın.</b>` : ""}</p>
    ${s.fieldNote || notes.length ? `<p class="memo"><b>Saha notu:</b> ${esc([...notes, s.fieldNote].filter(Boolean).join(" · "))}</p>` : ""}
    <div id="placeBox"></div></section>
  <fieldset class="sec" ${dis}><legend>Sonuç</legend><div class="opts two">${C.RESULTS.map(v => opt("tespitSonucu", v, C.str(rep.tespitSonucu) === v)).join("")}</div></fieldset>
  <fieldset class="sec" id="occ" ${dis}><legend>Kullanım</legend>
    <div class="opts">${C.USES.map(v => opt("kullanimAmaclari", v, C.str(rep.kullanimAmaclari) === v)).join("")}</div>
    ${f("kullaniciAdi", "Kullanıcı / fuzuli şagil", 'autocapitalize="words"')}
    ${f("kullaniciKimlik", "T.C. / Vergi no", 'inputmode="numeric" maxlength="11"')}<p class="hint" id="idHint"></p>
    <div class="pair">${f("kullanimAlani", "Kullanım alanı (m²)", 'inputmode="decimal"')}<button type="button" data-act="draw" ${C.geometry(p).length ? "" : "disabled"}>Haritada çiz</button></div><p class="hint" id="areaHint"></p>
    ${f("baslangicTarihi", "Kullanım başlangıcı", 'type="date"')}
    <label>Adres / iletişim<textarea name="kullaniciAdres" rows="2" ${dis}>${esc(C.str(rep.kullaniciAdres))}</textarea></label></fieldset>
  <section class="sec"><h2>Fotoğraf</h2><div id="photos" class="photos"></div>${L_ ? "" : `<label>Çekeceğiniz fotoğraf<select id="ptype">${C.PHOTO_TYPES.map(t => `<option ${t === (cur.ptype || "") ? "selected" : ""}>${t}</option>`).join("")}</select></label><div class="btns"><button type="button" class="main" data-act="camera">Fotoğraf çek</button><button type="button" data-act="gallery">Galeriden seç</button></div>`}</section>
  <section class="sec"><h2>Açıklama</h2><textarea name="aciklama" rows="4" aria-label="Açıklama" ${dis} placeholder="Sahada gördükleriniz">${esc(C.str(rep.aciklama))}</textarea></section>
  <fieldset class="sec" ${dis}><legend>İmza</legend><div class="opts two">${C.SIGN_STATES.map(v => opt("imzaDurumu", v, C.str(rep.imzaDurumu) === v)).join("")}</div><div id="signBox"></div></fieldset>
  <fieldset class="sec" ${dis}><label class="sw"><input type="checkbox" id="rev" ${s.revisit?.required ? "checked" : ""}><span>Tekrar gidilecek</span></label><div id="revWhy"></div></fieldset>
  <details class="sec" ${more ? "open" : ""}><summary>Saha notu ve büro işleri</summary><fieldset ${dis}><div class="opts">${C.NOTE_TAGS.map(v => opt("note", v, notes.includes(v))).join("")}</div><label>Bir sonraki gidiş için not<textarea id="fnote" rows="2">${esc(s.fieldNote || "")}</textarea></label><p class="lbl">Büroda yapılacaklar</p><div class="opts">${C.OFFICE_TASKS.map(v => opt("task", v, tasks.includes(v))).join("")}</div><button type="button" data-act="entry">${s.entryPoint ? "Giriş noktasını yenile" : "Bulunduğum yeri giriş noktası yap"}</button></fieldset></details>
  ${r.history.length ? `<details class="sec"><summary>Geçmiş (${r.history.length})</summary><ol class="hist">${[...r.history].reverse().map(h => `<li><b>${esc(C.str(h.report?.tespitSonucu) || "Sonuç yok")}</b><span>${esc([C.fmtDate(h.at), C.str(h.report?.kullaniciAdi), C.str(h.report?.kullanimAlani) && `${C.str(h.report.kullanimAlani)} m²`, h.source].filter(Boolean).join(" · "))}</span>${h.photos?.[0]?.startsWith?.("data:image/") ? `<img alt="Önceki fotoğraf" src="${esc(h.photos[0])}">` : ""}</li>`).join("")}</ol></details>` : ""}
  ${L_ ? "" : '<div class="act-bar"><span id="saved" role="status"></span><button class="main" data-act="complete">Tespiti tamamla</button></div>'}`;
  renderOcc(); renderPlace(); renderPhotos(); renderSign(); renderRevisit();
  if (!L_ && C.touched(r)) $("#saved").textContent = `Kayıtlı · ${C.fmtDate(s.updatedAt)}`;
}
function renderOcc() {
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
    const k = Math.cos(g[0][1] * Math.PI / 180), T = q => [q[0] * k, -q[1]], near = at && C.distanceToParcel(at, g) < Math.max(120, Math.sqrt(C.polygonArea(g)) * 1.5), all = [...g, ...(near ? [at] : [])].map(T), x0 = Math.min(...all.map(q => q[0])), y0 = Math.min(...all.map(q => q[1])), w = Math.max(...all.map(q => q[0])) - x0, h = Math.max(...all.map(q => q[1])) - y0, z = Math.min(296 / (w || 1e-9), 136 / (h || 1e-9)), F = q => { const [x, y] = T(q); return `${((320 - w * z) / 2 + (x - x0) * z).toFixed(1)},${((160 - h * z) / 2 + (y - y0) * z).toFixed(1)}`; }, d = C.drawing(r);
    svg = `<svg class="plan" viewBox="0 0 320 160" role="img" aria-label="Parsel sınırı"><polygon points="${g.map(F).join(" ")}"/>${d.length > 2 ? `<polygon class="o" points="${d.map(F).join(" ")}"/>` : ""}${near ? `<circle cx="${F(at).split(",")[0]}" cy="${F(at).split(",")[1]}" r="7"/>` : ""}</svg>`;
    if (m) { const q = C.distanceToParcel(m, g); text = q === 0 ? "Parselin içindesiniz" : `Parsel sınırına ${C.fmtDist(q)}`; cls = q === 0 ? "good" : q > 100 ? "bad" : ""; } else text = gpsErr || "Parsel sınırı hazır.";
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
async function leaveRecord() { try { await flush(); } catch {} urls.forEach(u => URL.revokeObjectURL(u)); urls = []; cur = null; $("#v-rec").innerHTML = ""; }
function onHide() { if (cur?.dirty) { const { rev, ...r } = cur.r; try { localStorage.setItem(JOURNAL, JSON.stringify({ pkg: pkg.id, r })); } catch {} flush().catch(() => {}); } }
/** Uygulama yazarken kapandıysa son yazılanları geri getirir. */
async function recover() {
  const j = pref("son"); if (!j?.r) return;
  if (packs.some(x => x.id === j.pkg)) { const old = (await S.records(j.pkg)).get(j.r.propertyId); if (old?.status !== "completed" && (j.r.saha?.updatedAt || "") > (old?.saha?.updatedAt || "")) { const ph = new Set((old?.saha?.photoMeta || []).map(m => m.id)); j.r.saha.photoMeta = (j.r.saha.photoMeta || []).filter(m => ph.has(m.id)); await S.saveRecords(j.pkg, [{ ...j.r, rev: old?.rev || 0 }]); } }
  pref("son", null);
}
async function completeRecord() {
  await flush(); const { p, r, base } = cur, photos = r.saha.photoMeta || [];
  if (r.saha.revisit?.required) return ask({ title: "Önce “Tekrar gidilecek” işaretini kaldırın", text: "Tekrar gidilecek parsel tamamlanmış sayılmaz. Bugünlük bu kadarsa geri dönün; yazdıklarınız kayıtlı." });
  if (!r.saha.gps && freshGps()) { const d = C.geometry(p).length ? C.distanceToParcel(here(), C.geometry(p)) : 0; if (d <= Math.max(50, gps.accuracy * 2)) r.saha.gps = { ...gps }; }
  const v = C.validate(p, r, photos.length);
  if (v.errors.length) return ask({ title: "Tamamlamak için eksikler var", html: `<ul class="errs">${v.errors.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` });
  const res = C.str(r.report.tespitSonucu), wipe = !C.OCCUPIED.includes(res) && (C.occupantIn({ ...r.report, tespitSonucu: [] }) || C.drawing(r).length);
  if (wipe && !await confirmBox("Kullanım bilgileri silinecek", `Sonuç “${res}”. Kayıtta kullanıcı veya kullanım bilgisi duruyor${C.str(r.report.kullaniciAdi) ? ` (${C.str(r.report.kullaniciAdi)})` : ""}. Tamamlanırsa silinir${C.occupantIn(base.report) ? ", önceki hali geçmişte kalır" : ""}.`, "Sil ve devam et", "danger")) return;
  if (v.warnings.length && !await ask({ title: "Böyle tamamlansın mı?", html: `<ul>${v.warnings.map(x => `<li>${esc(x)}</li>`).join("")}</ul>`, buttons: [["", "Geri dön"], ["1", "Tamamla", "main"]] })) return;
  if (wipe) { if (C.occupantIn(base.report)) C.pushHistory(r, { ...C.snapshot(base, "Silinmeden önceki bilgi"), at: base.saha.updatedAt || nowIso() }); C.clearOccupant(r); }
  const at = nowIso(), score = Math.max(0, 100 - v.warnings.length * 6);
  Object.assign(r.saha, { updatedAt: at, completedAt: at, evidence: { score, label: v.warnings.length ? "Kontrol" : "Hazır", missing: [], warn: v.warnings }, completionCheck: { score, label: v.warnings.length ? "Kontrol gerekli" : "Sahada tamam", critical: [], warn: v.warnings, at } });
  const snap = C.snapshot(r); snap.photos = (await Promise.all(photos.slice(0, 1).map(m => thumb(m.id)))).filter(Boolean); C.pushHistory(r, snap);
  r.status = "completed";
  try { await flush({}); } catch (e) { r.status = "draft"; return; }
  toast(`${label(p)} tamamlandı.`); history.length > 1 ? history.back() : go("#/liste");
}
async function reopen() {
  if (!await confirmBox("Düzeltmeye açılsın mı?", "Şimdiki hali geçmişte kalır. Kayıt taslağa döner; düzelttikten sonra yeniden tamamlamanız gerekir.", "Düzeltmeye aç")) return;
  const r = cur.r; C.pushHistory(r, C.snapshot(r)); r.status = "draft"; r.saha.reopenedAt = r.saha.updatedAt = nowIso();
  await flush({}); cur.base = structuredClone(r); renderRecord();
}
/* fotoğraf */
async function toJpeg(src, max, q) {
  const u = URL.createObjectURL(src), im = new Image();
  try { im.src = u; await im.decode(); const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement("canvas"); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); const b = await new Promise(ok => c.toBlob(ok, "image/jpeg", q)); c.width = c.height = 0; if (!b) throw Error("Fotoğraf işlenemedi"); return b; }
  finally { URL.revokeObjectURL(u); }
}
const dataUrl = b => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = () => no(f.error); f.readAsDataURL(b); });
async function thumb(id) { try { const x = await S.photo(id); return x ? await dataUrl(await toJpeg(new Blob([x.buf], { type: x.type }), 480, .6)) : ""; } catch { return ""; } }
async function addPhotos(files, fromCamera) {
  const c = cur; if (!c || locked() || !files.length) return;
  const type = c.ptype || C.PHOTO_TYPES[0], g = C.geometry(c.p); let pos = null;
  if (fromCamera) { if (!freshGps() && pref("gps")) await needGps(5000).catch(() => {}); pos = freshGps() && { lat: gps.lat, lon: gps.lon, accuracy: gps.accuracy, at: gps.at }; }
  if (pos && g.length) { const d = C.distanceToParcel([pos.lon, pos.lat], g); if (d > Math.max(80, pos.accuracy + 50) && !await confirmBox("Yanlış parselde olabilirsiniz", `Bulunduğunuz yer bu parsele ${C.fmtDist(d)} uzakta. Fotoğraf yine de eklensin mi?`, "Yine de ekle")) return; }
  let n = 0, bad = 0;
  for (const f of files) {
    if ((c.r.saha.photoMeta || []).length >= C.MAX_PHOTOS) { toast(`Bir parsele en çok ${C.MAX_PHOTOS} fotoğraf eklenir.`); break; }
    let b; try { b = await toJpeg(f, 1600, .75); } catch { bad++; continue; }
    const m = { id: uuid(), type, at: nowIso(), gps: pos || null, heading: null, quality: null, source: fromCamera ? "kamera" : "galeri" }, buf = await b.arrayBuffer();
    c.r.saha.photoMeta = [...(c.r.saha.photoMeta || []), m]; c.r.saha.updatedAt = nowIso();
    try { c.dirty = false; await store([c.r], { add: [{ id: m.id, buf, type: "image/jpeg" }] }); n++; }
    catch { c.r.saha.photoMeta = c.r.saha.photoMeta.filter(x => x !== m); toast("Fotoğraf KAYDEDİLEMEDİ."); break; }
  }
  if (cur === c) { renderPhotos(); renderPlace(); }
  if (n) toast(`${n} fotoğraf kaydedildi${fromCamera && !pos ? " (güncel konum olmadığı için konumsuz)" : ""}.`); else if (bad) toast("Dosya fotoğraf olarak okunamadı.");
}
async function removePhoto(id) {
  if (!await confirmBox("Fotoğraf silinsin mi?", "Bu işlem geri alınamaz.", "Sil", "danger")) return;
  const r = cur.r, old = r.saha.photoMeta; r.saha.photoMeta = old.filter(m => m.id !== id); r.saha.updatedAt = nowIso();
  try { cur.dirty = false; await store([r], { remove: [id] }); } catch { r.saha.photoMeta = old; } renderPhotos();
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

/* ---------- Dosyalar ---------- */
async function renderFiles() {
  const all = [...recs.values()], un = all.filter(C.isUnexported).length, t = all.filter(C.touched).length, b = await S.kvGet("backupAt").catch(() => ""), last = all.reduce((a, r) => (r.saha?.updatedAt || "") > a ? r.saha.updatedAt : a, ""), kmlNo = pkg ? pkg.properties.filter(p => !C.geometry(p).length) : [];
  const est = await navigator.storage?.estimate?.().catch(() => null), kr = pkg ? pkg.properties.filter(C.kmlNeedsReview) : [];
  $("#v-files").innerHTML = `<header class="files-h"><h1>Dosyalar</h1></header>
  <section class="sec"><h2>Telefona ekle</h2><p>METS saha paketi, Excel taşınmaz listesi, KML veya yedek. Türünü program anlar.</p><button class="main wide" data-act="add">Dosya ekle</button><button class="link" data-act="template">Boş Excel şablonunu indir</button></section>
  ${pkg ? `<section class="sec"><h2>Sonuçları al</h2><p class="${un ? "bad" : "good"}">${un ? `${un} tespit henüz bilgisayara aktarılmadı.` : t ? "Bütün tespitler aktarıldı." : "Henüz tespit yok."}</p><div class="stack">${pkg.kind === "mets" ? `<button data-act="outMets" ${t || C.kmlUpdates(pkg).length ? "" : "disabled"}><b>METS sonuç dosyası</b><span>Masaüstü METS'e yüklemek için</span></button>` : ""}<button data-act="outXlsx"><b>Excel listesi</b><span>${pkg.properties.length} taşınmaz, tespit bilgileriyle</span></button><button data-act="outZip" ${t ? "" : "disabled"}><b>Excel ve fotoğraflar</b><span>ZIP içinde, parsel adlarıyla</span></button></div></section>
  <section class="sec"><h2>Yedek</h2><p class="${t && (!b || last > b) ? "bad" : ""}">${b ? `Son yedek: ${C.fmtDate(b)}${last > b ? ". Sonrasında yeni kayıt var." : ""}` : t ? "Henüz yedek alınmadı." : "Kayıt oluşunca buradan yedekleyin."}</p><button class="wide" data-act="backup">Yedek al</button></section>
  <section class="sec"><h2>Parsel sınırları (KML)</h2><p>${kmlNo.length ? `${kmlNo.length} taşınmazın sınırı yok.` : "Bütün taşınmazların sınırı var."}${kr.length ? ` ${kr.length} sınır kontrol bekliyor.` : ""}</p>${kmlNo.length || kr.length ? `<button class="link" data-act="kmlList">Listeyi gör</button>` : ""} <a class="link" href="https://parselsorgu.tkgm.gov.tr/" target="_blank" rel="noopener">TKGM Parsel Sorgu</a></section>` : ""}
  ${packs.length ? `<section class="sec"><h2>Telefondaki listeler</h2>${packs.map(x => `<div class="pk"><div><b>${esc(x.name)}</b><span>${x.properties.length} taşınmaz · ${C.fmtDate(x.loadedAt, false)} yüklendi</span></div>${x === pkg ? "<em>Açık</em>" : `<button data-act="usePk" data-id="${esc(x.id)}">Aç</button>`}<button data-act="delPk" data-id="${esc(x.id)}" aria-label="${esc(x.name)} listesini sil">Sil</button></div>`).join("")}</section>` : ""}
  <p class="foot">METS Saha ${C.VERSION}${est?.usage ? ` · ${Math.max(1, Math.round(est.usage / 1048576))} MB kullanılıyor` : ""}<br>Veriler yalnız bu telefonda durur.</p>`;
}
const PROBLEM = list => list.length ? `<details ${list.length < 6 ? "open" : ""}><summary>${list.length} satırda sorun var</summary><ul>${list.slice(0, 50).map(x => `<li>${esc(x)}</li>`).join("")}</ul></details>` : "";
async function addFiles(files) {
  const kml = []; let other = 0;
  for (const f of files) {
    const buf = await f.arrayBuffer(), u8 = new Uint8Array(buf, 0, Math.min(4, buf.byteLength)), zip = u8[0] === 0x50 && u8[1] === 0x4B, n = f.name.toLowerCase();
    try {
      if (zip && n.endsWith(".kmz")) { const z = unzipSync(new Uint8Array(buf), { filter: x => /\.kml$/i.test(x.name) }); for (const k in z) kml.push([f.name, strFromU8(z[k])]); }
      else if (zip) { let y; try { y = unzipSync(new Uint8Array(buf), { filter: x => x.name === "yedek.json" }); } catch { throw Error("Dosya bozuk veya eksik inmiş."); } y["yedek.json"] ? await restoreZip(buf, JSON.parse(strFromU8(y["yedek.json"]))) : await addExcel(f.name, buf); other++; }
      else if (u8[0] === 0xD0 && u8[1] === 0xCF) await addExcel(f.name, buf);
      else {
        const t = new TextDecoder().decode(buf).replace(/^\ufeff/, "").trim();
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
  const old = packs.find(x => x.id === next.id);
  if (old) {
    if (!await confirmBox("Bu liste telefonda var", `“${old.name}” güncellensin mi? Yaptığınız tespitler ve telefonda eklediğiniz KML'ler korunur.`, "Güncelle")) return;
    const m = C.mergePackage(old, next), rr = await S.records(old.id), keep = m.dropped.filter(p => C.touched(rr.get(p.id))); m.properties.push(...keep); delete m.dropped;
    await S.putPackage(m); packs[packs.indexOf(old)] = m; await usePackage(m.id); toast(`Liste güncellendi: ${m.properties.length} taşınmaz.${keep.length ? ` Yeni pakette olmayan ${keep.length} tespitli taşınmaz korundu.` : ""}`, 5000);
  } else { const age = Math.floor((Date.now() - Date.parse(next.createdAt)) / 864e5); await S.putPackage(next); packs.push(next); await usePackage(next.id); toast(`${next.properties.length} taşınmaz eklendi.${age > 30 ? ` Paket ${age} günlük; güncelliğini kontrol edin.` : ""}`, 5000); }
  go("#/liste");
}
async function addExcel(name, buf) {
  const { sheet, rows } = readXlsx(buf), g = guessColumns(rows), w = Math.max(...rows.map(r => r.length)), head = rows[g.row] || [];
  const sels = FIELDS.map(([k, t]) => `<label>${t}<select data-f="${k}"><option value="-1">— yok —</option>${Array.from({ length: w }, (_, i) => `<option value="${i}" ${g.map[k] === i ? "selected" : ""}>${esc(head[i] || `${i + 1}. sütun`)}</option>`).join("")}</select></label>`).join("");
  let res; const nm = name.replace(/\.xlsx$/i, "");
  const ok = await ask({ title: "Excel listesini ekle", html: `<label>Listenin adı<input id="xn" value="${esc(nm)}"></label><p class="dim">“${esc(sheet)}” sayfası. Sütunlar doğru mu?</p><div class="cols">${sels}</div><div id="xp"></div>`, buttons: [["", "Vazgeç"], ["1", "Ekle", "main"]], onOpen: d => {
    const calc = () => { const m = Object.fromEntries($$("[data-f]", d).map(s => [s.dataset.f, +s.value])); res = rowsToProperties(rows, g.row, m); res.name = $("#xn", d).value.trim() || nm; $("#xp", d).innerHTML = `<p class="${res.props.length ? "good" : "bad"}"><b>${res.props.length} taşınmaz eklenecek.</b>${res.props[0] ? ` İlki: ${esc([res.props[0].mahalle, label(res.props[0]), res.props[0].yuzolcumu && `${res.props[0].yuzolcumu} m²`].filter(Boolean).join(", "))}` : " Parsel sütununu seçin."}</p>${PROBLEM(res.problems)}`; $(".main", d).disabled = !res.props.length; };
    d.oninput = calc; calc();
  } });
  $("#dlg").oninput = null; if (!ok) return;
  const old = packs.find(x => x.kind === "excel" && x.name === res.name);
  await addPackage({ id: old?.id || `EXCEL-${uuid()}`, kind: "excel", name: res.name, info: {}, createdAt: nowIso(), loadedAt: nowIso(), properties: res.props });
}
async function addKml(list, only = null) {
  if (!pkg) return ask({ title: "Önce taşınmaz listesi ekleyin", text: "KML dosyaları listedeki parsellerle eşleştirilir." });
  const ok = [], rev = [], no = [], P = pkg.properties;
  for (const [name, text] of list) {
    let rows; try { rows = C.readKml(text, name); } catch (e) { no.push(e.message); continue; }
    if (!rows.length) no.push(`${name}: içinde parsel sınırı yok`);
    for (const row of rows) {
      const t = row.name || name, m = C.matchKml(row, P); let hit = m.items;
      if (only) { if (hit.length && !hit.includes(only)) { no.push(`${t}: başka bir parselin KML'i`); continue; } if (!hit.length && (row.parsel || rows.length > 1)) { no.push(`${t}: ${label(only)} ile eşleşmiyor`); continue; } hit = [only]; }
      if (!hit.length) { no.push(`${t}: listede yok`); continue; }
      if (hit.length > 1 && !m.sure) { no.push(`${t}: ${hit.length} parsele uyuyor, ilçe/mahalle bilgisi eksik`); continue; }
      for (const p of hit) { if (C.geometry(p).length && p.kml?.status === "matched" && !p.kml.mobileAddedAt) { no.push(`${t}: masaüstünden gelen sınırı zaten var`); continue; } const why = C.applyKml(row, p, m.sure, m.method || "manual", P); why.length ? rev.push(`${label(p)}: ${why.join(", ")}`) : ok.push(label(p)); }
    }
  }
  if (ok.length || rev.length) { try { await S.putPackage(pkg); } catch (e) { alarm(e.message); return; } }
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
  setTimeout(() => URL.revokeObjectURL(url), 60000); return !!v;
}
const stamp = () => { const d = new Date(); return `${C.dayKey(d)}_${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`; };
const safe = s => String(s || "").normalize("NFC").replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "liste";
async function markExported(list, at) { const L2 = list.map(r => { const c = structuredClone(r); c.saha.lastExportedAt = at; return c; }); for (let i = 0; i < L2.length; i += 200) await store(L2.slice(i, i + 200)); }
async function busy(text, work) { const d = $("#dlg"); if (d.open) d.close(); d.innerHTML = `<h2>${esc(text)}</h2><p class="dim">Bu ekranı kapatmayın.</p>`; d.oncancel = e => e.preventDefault(); d.showModal(); await new Promise(r => setTimeout(r, 30)); try { return await work(); } finally { d.oncancel = null; if (d.open) d.close(); } }
const readPhoto = async m => { const x = m.id ? await S.photo(m.id) : null; return x ? new Blob([x.buf], { type: x.type }) : null; };
async function outMets() {
  const at = nowIso(), list = [...recs.values()].filter(C.touched); let lost = 0;
  const blob = await busy("Sonuç dosyası hazırlanıyor…", async () => {
    const { app, ...head } = { app: 0, packageId: pkg.id, exportedAt: at, pwaVersion: C.VERSION }, parts = [`{"app":"METS_SAHA_SONUCLARI","schemaVersion":4,${JSON.stringify(head).slice(1, -1)},"results":[`];
    for (const [i, r] of list.entries()) { const ph = []; const c = structuredClone(r); c.saha.photoMeta = []; for (const m of r.saha.photoMeta || []) { const b = await readPhoto(m); if (b) { ph.push(await dataUrl(b)); c.saha.photoMeta.push(m); } else lost++; } parts.push(new Blob([(i ? "," : "") + JSON.stringify(C.exportRecord(c, ph))])); }
    parts.push(`],"kmlUpdates":${JSON.stringify(C.kmlUpdates(pkg))}}`); return new Blob(parts, { type: "application/json" });
  });
  if (await deliver(`METS_Saha_Sonuclari_${stamp()}.json`, blob, `${list.length} tespit.${lost ? ` ${lost} fotoğraf okunamadı!` : ""} `)) { await markExported(list, at); toast(`${list.length} tespit aktarıldı olarak işaretlendi.`); renderFiles(); }
}
const COLS = [["İl", 10], ["İlçe", 14], ["Mahalle", 18], ["Ada", 8], ["Parsel", 8], ["Yüzölçümü (m²)", 14], ["Cinsi", 20], ["Taşınmaz No", 14], ["Durum", 14], ["Tespit Tarihi", 16], ["Tespit Sonucu", 20], ["Kullanım Amacı", 14], ["Kullanım Alanı (m²)", 14], ["Çizilen Alan (m²)", 14], ["Kullanım Başlangıcı", 14], ["Kullanıcı / Şagil", 24], ["T.C. / VKN", 14], ["Adres / İletişim", 28], ["Açıklama", 40], ["İmza Durumu", 18], ["Tekrar Gitme Nedeni", 20], ["Büroda Yapılacaklar", 26], ["Saha Notu", 26], ["Enlem", 11], ["Boylam", 11], ["GPS Hassasiyeti (m)", 12], ["Fotoğraf", 9]].map(([title, width]) => ({ title, width }));
function excelRows() {
  const num = v => C.parseNumber(v) ?? C.str(v);
  return [...pkg.properties].sort(byNo).map(p => { const r = recOf(p), t = C.touched(r), rep = t ? r.report : {}, s = r?.saha || {}, d = C.str(rep.baslangicTarihi).split("-"); return [p.il, p.ilce, p.mahalle, C.str(p.ada), C.str(p.parsel), num(p.yuzolcumu), p.cinsi, C.str(p.tasinmazNo || p.zeminId), C.STATE_TEXT[C.stateOf(r)], t ? C.fmtDate(s.completedAt || s.updatedAt) : "", C.str(rep.tespitSonucu), C.str(rep.kullanimAmaclari), num(rep.kullanimAlani), s.occupationAreaM2 || "", d.length === 3 ? d.reverse().join(".") : "", C.str(rep.kullaniciAdi), C.str(rep.kullaniciKimlik), C.str(rep.kullaniciAdres), C.str(rep.aciklama), C.str(rep.imzaDurumu), s.revisit?.required ? s.revisit.reason : "", (s.officeTasks || []).join(", "), [...(s.fieldNoteTags || []), s.fieldNote].filter(Boolean).join(" · "), s.gps ? s.gps.lat.toFixed(6) : "", s.gps ? s.gps.lon.toFixed(6) : "", s.gps ? Math.round(s.gps.accuracy || 0) : "", (s.photoMeta || []).length || ""]; });
}
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
async function outExcel(zip) {
  const at = nowIso(), list = [...recs.values()].filter(C.touched), base = `Saha_${safe(pkg.name)}_${stamp()}`, x = writeXlsx("Saha Tespit", COLS, excelRows());
  let blob = new Blob([x], { type: XLSX }), lost = 0;
  if (zip) blob = await busy("Fotoğraflar toplanıyor…", () => zipBlob(async add => {
    await add(`${base}.xlsx`, x); const used = new Map();
    for (const p of pkg.properties) { const r = recOf(p); if (!r) continue; let dir = safe(`${p.mahalle || ""}_${p.ada || "0"}_${p.parsel}`); const k = used.get(dir) || 0; used.set(dir, k + 1); if (k) dir += `_${safe(p.tasinmazNo || p.zeminId || k + 1)}`; let i = 0; for (const m of r.saha.photoMeta || []) { const b = await readPhoto(m); if (b) await add(`Fotograflar/${dir}/${++i}_${safe(m.type)}.jpg`, new Uint8Array(await b.arrayBuffer())); else lost++; } if (r.signature?.startsWith("data:image/png")) await add(`Fotograflar/${dir}/Imza.png`, new Uint8Array(await (await unData(r.signature)).arrayBuffer())); }
  }));
  if (await deliver(`${base}.${zip ? "zip" : "xlsx"}`, blob, lost ? `${lost} fotoğraf okunamadı! ` : "") && list.length) { await markExported(list, at); renderFiles(); }
}
function unData(u) { const [h, b] = u.split(","), s = atob(b), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return new Blob([a], { type: h.slice(5).split(";")[0] }); }
/** ZIP'i parça parça Blob'a yazar; bütün fotoğrafları aynı anda bellekte tutmaz. */
async function zipBlob(fill) {
  const parts = []; let err = null, end; const done = new Promise(r => { end = r; });
  const z = new Zip((e, d, last) => { if (e) { err = e; end(); } else { parts.push(new Blob([d])); if (last) end(); } });
  await fill(async (name, u8) => { const f = new ZipPassThrough(name); z.add(f); f.push(u8, true); if (err) throw err; });
  z.end(); await done; if (err) throw err; return new Blob(parts, { type: "application/zip" });
}
async function backup() {
  await flush().catch(() => {}); const at = nowIso(); let n = 0, ph = 0, lost = 0;
  const blob = await busy("Yedek hazırlanıyor…", () => zipBlob(async add => {
    const records = {}; for (const x of packs) records[x.id] = x === pkg ? [...recs.values()] : [...(await S.records(x.id)).values()];
    if (cur?.dirty) records[pkg.id] = [...records[pkg.id].filter(r => r.propertyId !== cur.r.propertyId), cur.r]; // yazılamayan son hal de yedeğe girsin
    n = Object.values(records).flat().length;
    await add("yedek.json", strToU8(JSON.stringify({ app: "METS_SAHA2_YEDEK", version: 1, appVersion: C.VERSION, at, packages: packs, records })));
    for (const r of Object.values(records).flat()) for (const m of r.saha?.photoMeta || []) { const b = await readPhoto(m); if (b) { await add(`foto/${m.id}`, new Uint8Array(await b.arrayBuffer())); ph++; } else lost++; }
  }));
  if (await deliver(`METS_Saha2_Yedek_${stamp()}.zip`, blob, `${packs.length} liste, ${n} kayıt, ${ph} fotoğraf.${lost ? ` ${lost} fotoğraf okunamadı!` : ""} `)) { await S.kvSet("backupAt", at); toast("Yedek tarihi kaydedildi."); if (view === "files") renderFiles(); }
}
const goodRec = r => r && typeof r === "object" && r.propertyId != null && typeof (r.report ?? {}) === "object";
/** Yedekten gelen liste ve kayıtları ekler. Telefondaki daha yeni kayıt hiçbir zaman ezilmez. */
async function importAll(list, photoOf) {
  let added = 0, kept = 0, ph = 0, lost = 0;
  for (const { pack, records } of list) {
    const old = packs.find(x => x.id === pack.id); let use = pack;
    if (old) { use = C.mergePackage(pack, old); const have = new Set(old.properties.map(p => p.id)); use.properties.push(...pack.properties.filter(p => !have.has(p.id))); delete use.dropped; }
    await S.putPackage(use); if (old) packs[packs.indexOf(old)] = use; else packs.push(use);
    const now = await S.records(pack.id);
    for (const x of records) {
      const o = now.get(x.propertyId); if (o && (o.saha?.updatedAt || "") >= (x.saha?.updatedAt || "")) { kept++; continue; }
      const r = { ...x, report: x.report || {}, saha: { ...(x.saha || {}) }, signature: x.signature || "", history: Array.isArray(x.history) ? x.history : [], rev: o?.rev || 0 }, add = [], metas = [];
      for (const m of r.saha.photoMeta || []) { const buf = await photoOf(m); if (!buf) { lost++; continue; } const id = uuid(); add.push({ id, buf, type: "image/jpeg" }); metas.push({ ...m, id }); ph++; }
      r.saha.photoMeta = metas; await S.saveRecords(pack.id, [r], { add, remove: (o?.saha?.photoMeta || []).map(m => m.id).filter(Boolean) }); added++;
    }
  }
  await usePackage(list[0].pack.id);
  return `${added} kayıt ve ${ph} fotoğraf geri yüklendi.${kept ? ` ${kept} kayıt telefonda aynı veya daha yeni olduğu için değişmedi.` : ""}${lost ? ` ${lost} fotoğraf yedekte bulunamadı!` : ""}`;
}
async function restoreZip(buf, j) {
  const fail = () => { throw Error("Yedek dosyası bozuk. Telefondaki veriler değişmedi."); };
  if (j?.app !== "METS_SAHA2_YEDEK" || !Array.isArray(j.packages) || !j.packages.length || !j.records) fail();
  for (const p of j.packages) if (!p?.id || !Array.isArray(p.properties) || !Array.isArray(j.records[p.id] || []) || !(j.records[p.id] || []).every(goodRec)) fail();
  const n = Object.values(j.records).flat().length;
  if (!await confirmBox("Yedek geri yüklensin mi?", `${C.fmtDate(j.at)} tarihli yedek: ${j.packages.length} liste, ${n} kayıt.\n\nTelefondaki daha yeni kayıtlar korunur, hiçbir liste silinmez.`, "Geri yükle")) return;
  const u8 = new Uint8Array(buf), t = await busy("Yedek geri yükleniyor…", () => importAll(j.packages.map(p => ({ pack: p, records: j.records[p.id] || [] })), async m => { const k = `foto/${m.id}`, x = unzipSync(u8, { filter: f => f.name === k })[k]; return x ? x.slice().buffer : null; }));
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
  const x = packs.find(q => q.id === id), rr = [...(await S.records(id)).values()].filter(C.touched), un = rr.filter(C.isUnexported).length;
  if (!await confirmBox(`“${x.name}” silinsin mi?`, `${x.properties.length} taşınmaz, ${rr.length} tespit ve fotoğrafları telefondan silinir; geri alınamaz.${un ? `\n\nDİKKAT: ${un} tespit henüz aktarılmadı.` : ""}`, un ? "Aktarılmadan sil" : "Sil", "danger")) return;
  if (un && !await confirmBox("Son kez soruyorum", `${un} aktarılmamış tespit kalıcı olarak silinecek.`, "Evet, sil", "danger")) return;
  await S.deletePackage(id); packs = packs.filter(q => q !== x); if (pkg === x) await usePackage(packs[0]?.id); renderFiles(); toast("Liste silindi.");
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
    if (name === "note" || name === "task") { const k = name === "note" ? "fieldNoteTags" : "officeTasks", a = new Set(r.saha[k] || []); on ? a.add(v) : a.delete(v); r.saha[k] = [...a]; b.setAttribute("aria-pressed", on); }
    else { const arr = name !== "imzaDurumu"; r.report[name] = on ? (arr ? [v] : v) : (arr ? [] : ""); $$(`[data-name="${name}"]`, $("#v-rec")).forEach(x => x.setAttribute("aria-pressed", on && x === b)); }
    touch(); renderOcc(); renderSign();
  },
  async gps() { try { const g = await needGps(), d = C.geometry(cur.p).length ? C.distanceToParcel(here(), C.geometry(cur.p)) : 0; if (d > Math.max(100, g.accuracy * 2) && !await confirmBox("Parselden uzaktasınız", `Parsel sınırına ${C.fmtDist(d)}. Konum yine de kaydedilsin mi?`, "Yine de kaydet")) return; cur.r.saha.gps = { ...g }; touch(); renderPlace(); toast(`Konum kaydedildi (±${Math.round(g.accuracy)} m).`); } catch (e) { toast(e.message, 6000); } },
  async entry() { try { const g = await needGps(), d = C.geometry(cur.p).length ? C.distanceToParcel(here(), C.geometry(cur.p)) : 0; if (d > 250 && !await confirmBox("Parselden uzaktasınız", `Giriş noktası parsele ${C.fmtDist(d)} uzakta olacak.`, "Yine de kaydet")) return; cur.r.saha.entryPoint = { lat: g.lat, lon: g.lon, accuracy: g.accuracy, at: g.at }; touch(); toast("Giriş noktası kaydedildi; yol tarifi buraya götürür."); } catch (e) { toast(e.message, 6000); } },
  onMap: () => { sel = cur.p.id; bulk = false; const g = C.geometry(cur.p); mapFit = false; if (!place().includes(cur.p)) { ui.ilce = cur.p.ilce || ""; ui.mah = cur.p.mahalle || ""; } go("#/harita"); setTimeout(() => map.fitBounds(L.latLngBounds(g.map(ll)), { padding: [60, 120], maxZoom: 19, animate: false }), 60); },
  async kmlOk() { if (!await confirmBox("Parsel sınırı doğru mu?", `${cur.p.kml.message || ""}\n\nHaritada kontrol ettiyseniz onaylayın.`, "Sınır doğru")) return; cur.p.kml = { ...cur.p.kml, status: "matched", message: "Sahada elle onaylandı", confirmedAt: nowIso(), mobileAddedAt: cur.p.kml.mobileAddedAt || nowIso() }; await S.putPackage(pkg); renderPlace(); },
  async draw() { await flush(); startDraw(cur.p); }, oneKml: () => $("#kmlFile").click(),
  async camera() { await flush().catch(() => {}); $("#camFile").click(); }, async gallery() { await flush().catch(() => {}); $("#galFile").click(); },
  delPhoto: b => removePhoto(b.dataset.id), zoom: b => ask({ title: b.alt, html: `<img class="zoom" src="${b.src}" alt="">`, buttons: [["", "Kapat"]] }),
  sign: signature, async signClear() { if (await confirmBox("İmza silinsin mi?", "", "Sil", "danger")) { cur.r.signature = ""; delete cur.r.saha.signedText; delete cur.r.saha.signedAt; touch(); renderSign(); } },
  outMets, outXlsx: () => outExcel(false), outZip: () => outExcel(true), backup, usePk: async b => { await usePackage(b.dataset.id); go("#/liste"); }, delPk: b => deletePk(b.dataset.id), kmlList,
  template: () => deliver("Tasinmaz_Listesi_Sablonu.xlsx", new Blob([writeXlsx("Taşınmazlar", FIELDS.map(([, t]) => ({ title: t, width: 18 })), [["Erzurum", "Örnek ilçe", "Örnek mahalle", "101", "3", 9440, "Tarla", "12345678"]])], { type: XLSX })),
  reload: () => { waiting ? waiting.postMessage("guncelle") : location.reload(); }
};
document.addEventListener("click", e => { const b = e.target.closest("[data-act]"); if (!b || b.disabled) return; Promise.resolve().then(() => ACT[b.dataset.act](b)).catch(err => { console.error(err); if ($("#alarm").hidden) toast(err.message || "İşlem yapılamadı", 5000); }); });
document.addEventListener("input", e => {
  const t = e.target;
  if (t.id === "q") { ui.q = t.value; ui.shown = 60; renderRows(); return; }
  if (!cur || !t.closest("#v-rec")) return;
  if (t.id === "ptype") { cur.ptype = t.value; return; }
  if (locked()) return; const r = cur.r;
  if (t.name) { r.report[t.name] = t.value; touch(); renderOcc(); if (r.signature) renderSign(); }
  else if (t.id === "fnote") { r.saha.fieldNote = t.value; touch(); }
  else if (t.id === "rev") { r.saha.revisit = t.checked ? { required: true, reason: C.REVISIT_REASONS[0], at: nowIso() } : { required: false, reason: "" }; touch(); renderRevisit(); }
  else if (t.id === "revReason") { r.saha.revisit.reason = t.value; touch(); }
});
const onFiles = (id, f) => $(id).addEventListener("change", e => { const a = [...e.target.files]; e.target.value = ""; if (a.length) f(a).catch(x => { console.error(x); toast(x.message, 5000); }); });
onFiles("#anyFile", addFiles);
onFiles("#camFile", a => addPhotos(a, true));
onFiles("#galFile", a => addPhotos(a, false));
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
  try { await S.openStore(); packs = await S.packages(); await recover().catch(console.error); const id = pref("pkg"); await usePackage(packs.some(x => x.id === id) ? id : packs[0]?.id); }
  catch (e) { console.error(e); alarm(`Telefondaki veri deposu açılamadı. ${e.message} Uygulamayı kapatıp yeniden açın.`, false); return; }
  await route(); offline().catch(console.error);
}
boot();
