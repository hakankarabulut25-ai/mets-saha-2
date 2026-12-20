// METS Saha 2 — telefondaki veri deposu. Her kayıt ve her fotoğraf ayrı saklanır.
import { photoIds } from "./core.js";
const DB = "mets-saha-2", STORES = ["packages", "records", "photos", "kv"];
let db = null, chain = Promise.resolve();
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

export async function openStore() {
  if (!window.indexedDB) throw Error("Bu tarayıcıda kalıcı depo yok. Safari'de özel sekme kullanmayın.");
  db = await new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => STORES.forEach(s => r.result.createObjectStore(s));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error || Error("Depo açılamadı"));
  });
  db.onclose = () => { db = null; };
  db.onversionchange = () => db?.close();
  navigator.storage?.persist?.().catch(() => {});
}
async function tx(mode, work) {
  for (let i = 0; ; i++) {
    if (!db) await openStore();
    let t;
    try { t = db.transaction(STORES, mode); } // iOS arka planda bağlantıyı kapatabiliyor: bir kez yeniden aç
    catch (e) { if (i || e?.name !== "InvalidStateError") throw e; db = null; continue; }
    const done = new Promise((ok, no) => { t.oncomplete = ok; t.onabort = () => no(t.failure || t.error || Error("Kayıt yapılamadı")); });
    done.catch(() => {});
    let out;
    try { out = await work(Object.fromEntries(STORES.map(s => [s, t.objectStore(s)])), t); }
    catch (e) { t.failure = e; try { t.abort(); } catch {} await done.catch(() => {}); throw e; }
    await done;
    return out;
  }
}
const write = work => { const p = chain.catch(() => {}).then(() => tx("readwrite", work)); chain = p; return p; };
export const settled = () => chain.catch(() => {});

const range = id => IDBKeyRange.bound([id], [id, []]);
export const packages = () => tx("readonly", s => req(s.packages.getAll()));
export const putPackage = pkg => write(s => { s.packages.put(pkg, pkg.id); });
export const records = async id => new Map((await tx("readonly", s => req(s.records.getAll(range(id))))).map(r => [r.propertyId, r]));
export const photo = id => tx("readonly", s => req(s.photos.get(id)));
export const kvGet = k => tx("readonly", s => req(s.kv.get(k)));
export const kvSet = (k, v) => write(s => { s.kv.put(v, k); });

/** Kayıtları fotoğraflarıyla aynı işlemde yazar: ya hepsi yazılır ya hiçbiri. */
export async function saveRecords(pkgId, list, { add = [], remove = [] } = {}) {
  const copies = list.map(r => structuredClone(r));
  await write(async s => {
    for (let i = 0; i < copies.length; i++) {
      const c = copies[i], k = [pkgId, c.propertyId], old = await req(s.records.get(k));
      if ((old?.rev || 0) !== (list[i].rev || 0)) throw Error("Bu kayıt başka bir pencerede değiştirilmiş. Üzerine yazılmadı; uygulamayı kapatıp yeniden açın.");
      c.rev = (old?.rev || 0) + 1;
      s.records.put(c, k);
    }
    for (const p of add) s.photos.put({ buf: p.buf, type: p.type }, p.id);
    for (const id of remove) s.photos.delete(id);
  });
  list.forEach((r, i) => { r.rev = copies[i].rev; });
}
export const deletePackage = pkgId => write(async s => {
  for (const r of await req(s.records.getAll(range(pkgId)))) for (const id of photoIds(r)) s.photos.delete(id);
  s.records.delete(range(pkgId));
  s.packages.delete(pkgId);
});

/** Toplu yükleme: paket yazma, kayıt taşıma ([pkgId, propertyId]) ve eski paket silme TEK işlemde. */
export const applyBatch = ({ put = [], moves = [], del = [] } = {}) => write(async s => {
  const seenTargets = new Set();
  for (const m of moves) {
    const tk = JSON.stringify([m.toPkgId, m.toPropId]);
    if (seenTargets.has(tk)) throw Error("Taşıma çakışması: iki kayıt aynı hedefe düşüyor. İşlem iptal edildi.");
    seenTargets.add(tk);
    const existing = await req(s.records.get([m.toPkgId, m.toPropId]));
    if (existing) throw Error("Taşıma çakışması: hedef parselde zaten kayıt var. İşlem iptal edildi.");
  }
  for (const pk of put) s.packages.put(pk, pk.id);
  for (const m of moves) {
    const rec = structuredClone(m.record);
    rec.propertyId = m.toPropId;
    const oldKey = [m.fromPkgId, m.fromPropId];
    const newKey = [m.toPkgId, m.toPropId];
    s.records.delete(oldKey);
    s.records.put(rec, newKey);
  }
  for (const pkgId of del) {
    s.records.delete(range(pkgId));
    s.packages.delete(pkgId);
  }
});
