// METS Saha 2 — Excel (.xlsx) okuma ve yazma
import { unzipSync, zipSync, strToU8, strFromU8 } from "./fflate.js";
const els = (n, t) => [...n.getElementsByTagNameNS("*", t)];
const xml = u8 => new DOMParser().parseFromString(strFromU8(u8), "application/xml");
const colIndex = ref => { let n = 0; for (const c of ref.replace(/\d/g, "")) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
const colName = i => { let s = ""; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };

/** İlk dolu sayfayı satır dizisi olarak verir. */
export function readXlsx(buf) {
  const u8 = new Uint8Array(buf);
  if (u8[0] === 0xD0 && u8[1] === 0xCF) throw Error("Bu dosya eski .xls biçiminde (veya parolalı). Excel'de “Farklı Kaydet” ile .xlsx yapıp yeniden seçin.");
  let z;
  try { z = unzipSync(u8, { filter: f => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(f.name) }); } catch { throw Error("Excel dosyası okunamadı."); }
  if (!z["xl/workbook.xml"]) throw Error("Bu dosya bir Excel (.xlsx) dosyası değil.");
  const strings = z["xl/sharedStrings.xml"] ? els(xml(z["xl/sharedStrings.xml"]), "si").map(si => els(si, "t").filter(t => t.parentNode.localName !== "rPh").map(t => t.textContent).join("")) : [];
  const rels = new Map(els(xml(z["xl/_rels/workbook.xml.rels"]), "Relationship").map(r => [r.getAttribute("Id"), r.getAttribute("Target").replace(/^(\.\.\/)+/, "").replace(/^\/?(xl\/)?/, "xl/")]));
  for (const sh of els(xml(z["xl/workbook.xml"]), "sheet")) {
    const id = [...sh.attributes].find(a => a.localName === "id" && a.name !== "sheetId")?.value, part = z[rels.get(id)];
    if (!part) continue;
    const rows = [];
    for (const r of els(xml(part), "row")) {
      const out = []; let next = 0;
      for (const c of els(r, "c")) {
        const i = c.getAttribute("r") ? colIndex(c.getAttribute("r")) : next, t = c.getAttribute("t"), v = els(c, "v")[0]?.textContent ?? "";
        next = i + 1;
        out[i] = t === "s" ? strings[+v] ?? "" : t === "inlineStr" ? els(c, "t").map(x => x.textContent).join("") : t === "str" ? v : t === "b" ? (v === "1" ? "Evet" : "Hayır") : t === "e" ? "" : v === "" ? "" : Number(v);
      }
      rows.push(Array.from(out, x => typeof x === "string" ? x.trim() : x ?? ""));
    }
    if (rows.some(r => r.some(x => x !== ""))) return { sheet: sh.getAttribute("name"), rows };
  }
  throw Error("Excel dosyasında dolu bir sayfa bulunamadı.");
}

export const FIELDS = [
  ["il", "İl", ["il", "il adi"]],
  ["ilce", "İlçe", ["ilce", "ilce adi"]],
  ["mahalle", "Mahalle / Köy", ["mahalle", "mahalle koy", "mahallesi", "koy", "mahalle adi", "koy mahalle", "mahalle koyu"]],
  ["ada", "Ada", ["ada", "ada no"]],
  ["parsel", "Parsel", ["parsel", "parsel no"]],
  ["yuzolcumu", "Yüzölçümü", ["yuzolcumu", "yuzolcumu m2", "yuz olcumu", "alan", "alan m2", "alani", "tapu alani", "yuzolcum"]],
  ["cinsi", "Cinsi / Nitelik", ["cinsi", "cins", "nitelik", "niteligi", "vasfi", "tapu cinsi", "ana tasinmaz nitelik"]],
  ["tasinmazNo", "Taşınmaz No", ["tasinmaz no", "tasinmazno", "dosya no"]],
  ["zeminId", "Zemin ID / TAKBİS No", ["zemin id", "zeminid", "zemin no", "takbis no", "takbisno"]],
  ["hazinePayi", "Hazine Payı", ["hazine payi", "hisse", "pay payda", "hazine hissesi"]],
  ["pay", "Pay (TAKPAS)", ["pay", "hazine pay"]],
  ["payda", "Payda (TAKPAS)", ["payda", "hazine payda"]]
];
const norm = v => String(v ?? "").toLocaleLowerCase("tr-TR").replace(/[çğıöşüâîû²]/g, c => ({ ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u", "²": "2" })[c]).replace(/[^a-z0-9]+/g, " ").trim();
/** Başlık satırını ve sütunları tahmin eder. */
export function guessColumns(rows) {
  let best = { row: 0, map: {}, n: 0 };
  rows.slice(0, 20).forEach((r, i) => {
    const h = r.map(norm), map = {}; let n = 0;
    for (const [k, , names] of FIELDS) { const c = names.map(x => h.indexOf(x)).find(x => x >= 0); if (c >= 0 && !Object.values(map).includes(c)) { map[k] = c; n++; } }
    if (n > best.n) best = { row: i, map, n };
  });
  return best;
}
const cell = v => String(v ?? "").trim();
function cleanSharePart(v) {
  const s = cell(v).replace(/\s+/g, "");
  if (!s) return "";
  // "1.200" / "2.400" (binlik ayraç) -> "1200" / "2400"
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return s.replace(/\./g, "");
  // "1,00" / "2,00" (ondalık sıfır) -> "1" / "2"
  if (/^\d+,0+$/.test(s)) return s.split(",")[0];
  if (/^\d+\.0+$/.test(s)) return s.split(".")[0];
  return s;
}
export function rowsToProperties(rows, head, map, defaults = {}) {
  const props = [], problems = [], ids = new Map(), seen = new Map();
  const hasPayda = map.payda >= 0;
  rows.slice(head + 1).forEach((r, i) => {
    const line = head + 2 + i, o = {};
    for (const [k] of FIELDS) o[k] = map[k] >= 0 ? (k === "yuzolcumu" || k === "hazinePayi" ? r[map[k]] ?? "" : cell(r[map[k]])) : "";
    if (!Object.values(o).some(v => v !== "")) return;
    if (!o.parsel) { problems.push(`${line}. satır: parsel numarası yok, atlandı`); return; }
    if (!o.il && defaults.il) o.il = cell(defaults.il);
    if (!o.ilce && defaults.ilce) o.ilce = cell(defaults.ilce);
    const pvRaw = cell(o.pay), pdRaw = cell(o.payda);
    const pv = cleanSharePart(pvRaw), pd = cleanSharePart(pdRaw);
    if (o.hazinePayi === "" || o.hazinePayi == null) {
      if (!hasPayda && pvRaw) {
        // Tek "Pay" sütunu: "1/2", "Tam" gibi doğrudan hazinePayi
        o.hazinePayi = pvRaw;
      } else if (pv && pd) {
        o.hazinePayi = `${pv}/${pd}`;
      } else if (pvRaw && !pdRaw) {
        o.hazinePayi = pvRaw;
        problems.push(`${line}. satır: ${o.ada || "—"}/${o.parsel} pay dolu (${pvRaw}) ama payda boş, kontrol edin`);
      }
    }
    delete o.pay; delete o.payda;
    const yz = typeof o.yuzolcumu === "number" ? o.yuzolcumu.toLocaleString("tr-TR", { maximumFractionDigits: 2 }) : o.yuzolcumu;
    const keyId = o.tasinmazNo || o.zeminId;
    let base = keyId ? `T-${keyId}` : `P-${[o.il, o.ilce, o.mahalle, o.ada, o.parsel].map(norm).join("|")}`;
    const fullSig = JSON.stringify([o.il, o.ilce, o.mahalle, o.ada, o.parsel, yz, o.cinsi, o.tasinmazNo, o.zeminId, o.hazinePayi].map(norm));
    if (seen.has(fullSig)) {
      problems.push(`${line}. satır: ${o.ada || "—"}/${o.parsel}, ${seen.get(fullSig)}. satırın tekrarı, atlandı`);
      return;
    }
    if (ids.has(base)) {
      const prevProp = props.find(x => x.id === base);
      if (!o.tasinmazNo && o.zeminId && prevProp && norm(prevProp.hazinePayi) !== norm(o.hazinePayi)) {
        const shareSlug = norm(o.hazinePayi).replace(/\s+/g, "") || `s${line}`;
        base = `${base}~${shareSlug}`;
        let k = 2;
        while (ids.has(base)) base = `${base}_${k++}`;
        problems.push(`${line}. satır: ${o.ada || "—"}/${o.parsel} aynı parselde ayrı hisse (${o.hazinePayi || "pay boş"}) olarak eklendi`);
      } else {
        problems.push(`${line}. satır: ${o.ada || "—"}/${o.parsel}, ${ids.get(base)}. satırın tekrarı, atlandı`);
        return;
      }
    }
    ids.set(base, line);
    seen.set(fullSig, line);
    props.push({ id: base, key: base, ...o, yuzolcumu: yz, zeminId: o.zeminId || "", geometry: [], kml: {}, report: {} });
  });
  return { props, problems };
}

const esc = v => String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/** columns: [{title,width}] · rows: değer dizileri (sayı → sayı hücresi, metin → metin hücresi) */
export function writeXlsx(sheetName, columns, rows) {
  const line = (cells, n, style) => `<row r="${n}">${cells.map((v, i) => v === "" || v == null || (typeof v === "number" && !Number.isFinite(v)) ? "" : typeof v === "number" ? `<c r="${colName(i)}${n}" s="${Number.isInteger(v) ? 2 : 3}"><v>${v}</v></c>` : `<c r="${colName(i)}${n}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`).join("")}</row>`;
  const last = colName(columns.length - 1), X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', M = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", P = "http://schemas.openxmlformats.org/package/2006";
  const files = {
    "[Content_Types].xml": `${X}<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `${X}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${X}<workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${esc(sheetName)}'!$A$1:$${last}$${rows.length + 1}</definedName></definedNames></workbook>`,
    "xl/_rels/workbook.xml.rels": `${X}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `${X}<styleSheet xmlns="${M}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF12303B"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf><alignment vertical="top" wrapText="1"/></xf><xf fontId="1" fillId="2" applyFont="1" applyFill="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="1" applyNumberFormat="1"><alignment vertical="top"/></xf><xf numFmtId="4" applyNumberFormat="1"><alignment vertical="top"/></xf></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `${X}<worksheet xmlns="${M}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || 14}" customWidth="1"/>`).join("")}</cols><sheetData>${line(columns.map(c => c.title), 1, 1)}${rows.map((r, i) => line(r, i + 2, 0)).join("")}</sheetData><autoFilter ref="A1:${last}${rows.length + 1}"/></worksheet>`
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}

export const CONTRACT_FIELDS = [
  ["ilce", "İlçe", ["ilce", "ilce adi"]],
  ["mahalle", "Mahalle / Köy", ["mahalle", "mahalle koy", "mahallesi", "koy", "mahalle adi", "koy mahalle"]],
  ["ada", "Ada", ["ada", "ada no"]],
  ["parsel", "Parsel", ["parsel", "parsel no"]],
  ["tasinmazNo", "Taşınmaz / Zemin No", ["tasinmaz no", "tasinmazno", "zemin no", "zemin id", "zeminid", "takbis no", "takbisno", "dosya no"]],
  ["type", "Sözleşme Türü", ["sozlesme turu", "tur", "turu", "izin turu", "kira turu", "islem turu"]],
  ["holder", "Sözleşme Sahibi", ["sozlesme sahibi", "sahibi", "kiraci", "hak sahibi", "lehtar", "adi soyadi", "unvan", "kullanan"]],
  ["start", "Başlangıç", ["baslangic", "baslangic tarihi", "sozlesme baslangic", "ilk tarih"]],
  ["end", "Bitiş", ["bitis", "bitis tarihi", "sozlesme bitis", "son tarih"]],
  ["no", "Sözleşme No", ["sozlesme no", "sozlesme numarasi", "belge no", "evrak no", "dosya no"]]
];

export function guessContractColumns(rows) {
  let best = { row: 0, map: {}, n: 0 };
  rows.slice(0, 20).forEach((r, i) => {
    const h = r.map(norm), map = {}; let n = 0;
    for (const [k, , names] of CONTRACT_FIELDS) {
      const c = names.map(x => h.indexOf(x)).find(x => x >= 0);
      if (c >= 0 && !Object.values(map).includes(c)) { map[k] = c; n++; }
    }
    if (n > best.n) best = { row: i, map, n };
  });
  return best;
}

/** Excel seri tarihini veya gg.aa.yyyy / yyyy-aa-gg metnini yyyy-aa-gg biçimine çevirir. Okunamazsa uydurmaz. */
export function parseExcelDate(v) {
  if (v === "" || v == null) return { iso: "", bad: false };
  const pad = n => String(n).padStart(2, "0");
  if (typeof v === "number" && Number.isFinite(v)) {
    if (v < 1 || v > 100000) return { iso: "", bad: true };
    const adj = v > 59 ? v - 1 : v;
    const d = new Date(Date.UTC(1899, 11, 31) + Math.floor(adj) * 86400000);
    if (isNaN(d)) return { iso: "", bad: true };
    return { iso: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, bad: false };
  }
  const s = String(v).trim();
  if (!s) return { iso: "", bad: false };
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const y = +m[1], mo = +m[2], da = +m[3], d = new Date(Date.UTC(y, mo - 1, da));
    return d.getUTCFullYear() === y && d.getUTCMonth() === mo - 1 && d.getUTCDate() === da ? { iso: s, bad: false } : { iso: "", bad: true };
  }
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (m) {
    const da = +m[1], mo = +m[2], y = +m[3], d = new Date(Date.UTC(y, mo - 1, da));
    return d.getUTCFullYear() === y && d.getUTCMonth() === mo - 1 && d.getUTCDate() === da ? { iso: `${y}-${pad(mo)}-${pad(da)}`, bad: false } : { iso: "", bad: true };
  }
  return { iso: "", bad: true };
}

export function rowsToContracts(rows, head, map, src = "") {
  const items = [], problems = [];
  rows.slice(head + 1).forEach((r, i) => {
    const line = head + 2 + i, o = {};
    for (const [k] of CONTRACT_FIELDS) {
      const raw = map[k] >= 0 ? r[map[k]] ?? "" : "";
      o[k] = (k === "start" || k === "end") ? raw : cell(raw);
    }
    if (!Object.values(o).some(v => v !== "")) return;
    if (!o.parsel && !o.tasinmazNo) { problems.push(`${line}. satır: parsel ve taşınmaz no yok, atlandı`); return; }
    const st = parseExcelDate(o.start), en = parseExcelDate(o.end);
    if (st.bad) problems.push(`${line}. satır: başlangıç tarihi okunamadı (“${cell(o.start)}”), kontrol edin`);
    if (en.bad) problems.push(`${line}. satır: bitiş tarihi okunamadı (“${cell(o.end)}”), kontrol edin`);
    items.push({
      ilce: o.ilce, mahalle: o.mahalle, ada: o.ada, parsel: o.parsel, tasinmazNo: o.tasinmazNo,
      type: o.type, holder: o.holder, start: st.iso, end: en.iso, no: o.no, src, at: new Date().toISOString()
    });
  });
  return { items, problems };
}
