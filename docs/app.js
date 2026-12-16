// Costco 价格调整 App（2026-12-15 从零重写）共用模块：本地数据库、旧数据清除、本地 OCR、价签/小票解析
'use strict';
window.CPA = (function () {
  var NS = 'costcoPA2';
  var DB_NAME = 'costcoPA2-db', DB_VER = 1;
  // 旧版（2026-12-15 之前）在浏览器里留下的东西。GitHub Pages 同一域名下其他 App（如拼图）也用 Firebase，只删 Costco 自己的键。
  var LEGACY = {
    dropDatabases: ['costco-receipts', 'firestore/[DEFAULT]/costco-price-app-amy/main'],
    keyedDeletes: [
      { db: 'firebaseLocalStorageDb', store: 'firebaseLocalStorage', key: 'firebase:authUser:AIzaSyCOEJMsFCO0SPMMG3QC6F3d0pZm1D3PExE:[DEFAULT]' },
      { db: 'firebase-heartbeat-database', store: 'firebase-heartbeat-store', key: '[DEFAULT]!1:594204398090:web:8f10e36a5e4c5fdcbc45f3' }
    ],
    storageKeys: ['firebase:authUser:AIzaSyCOEJMsFCO0SPMMG3QC6F3d0pZm1D3PExE:[DEFAULT]']
  };

  function $(s, root) { return (root || document).querySelector(s); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toNum(v) { if (v === '' || v == null) return null; var n = parseFloat(String(v).replace(',', '.').replace(/[^0-9.\-]/g, '')); return isFinite(n) ? Math.round(n * 100) / 100 : null; }
  function money(v) { var n = toNum(v); return n == null ? '' : n.toFixed(2); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fmtDT(iso) { var d = new Date(iso); return ymd(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function today() { return ymd(new Date()); }

  // ---------- 本地数据库（IndexedDB，新命名空间 costcoPA2-db） ----------
  var dbp = null;
  function openDB() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var r = indexedDB.open(DB_NAME, DB_VER);
      r.onupgradeneeded = function () { var db = r.result; ['wishlist', 'receipts'].forEach(function (s) { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id', autoIncrement: true }); }); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { dbp = null; rej(r.error); };
    });
    return dbp;
  }
  function run(store, mode, work) {
    return openDB().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction(store, mode), os = t.objectStore(store), out = { v: undefined };
        work(os, out);
        t.oncomplete = function () { res(out.v); };
        t.onerror = function () { rej(t.error); };
        t.onabort = function () { rej(t.error || new Error('写入被取消')); };
      });
    });
  }
  var DB = {
    addMany: function (store, recs) { return run(store, 'readwrite', function (os, out) { out.v = []; recs.forEach(function (r) { var q = os.add(r); q.onsuccess = function () { out.v.push(q.result); }; }); }); },
    all: function (store) { return run(store, 'readonly', function (os, out) { var q = os.getAll(); q.onsuccess = function () { out.v = q.result || []; }; }); },
    put: function (store, rec) { return run(store, 'readwrite', function (os) { os.put(rec); }); },
    del: function (store, id) { return run(store, 'readwrite', function (os) { os.delete(id); }); }
  };

  // ---------- 旧数据清除（只跑一次，结果记在 localStorage costcoPA2:legacyCleanup） ----------
  function listDBNames() { if (!indexedDB.databases) return Promise.resolve(null); return indexedDB.databases().then(function (l) { return l.map(function (d) { return d.name; }); }).catch(function () { return null; }); }
  function dropDB(name) { return new Promise(function (res) { var done = false; function fin(v) { if (!done) { done = true; res(v); } } try { var r = indexedDB.deleteDatabase(name); r.onsuccess = function () { fin(true); }; r.onerror = function () { fin(false); }; r.onblocked = function () { setTimeout(function () { fin('blocked'); }, 1500); }; } catch (e) { fin(false); } }); }
  function deleteKey(dbName, store, key) {
    return new Promise(function (res) {
      try {
        var r = indexedDB.open(dbName);
        r.onupgradeneeded = function () { try { r.transaction.abort(); } catch (e) {} res(false); };
        r.onerror = function () { res(false); };
        r.onsuccess = function () {
          var db = r.result;
          if (!db.objectStoreNames.contains(store)) { db.close(); return res(false); }
          var t = db.transaction(store, 'readwrite'), os = t.objectStore(store), found = false;
          var g = os.getKey ? os.getKey(key) : os.get(key);
          g.onsuccess = function () { if (g.result !== undefined) { found = true; os.delete(key); } };
          t.oncomplete = function () { db.close(); res(found); };
          t.onerror = function () { db.close(); res(false); };
        };
      } catch (e) { res(false); }
    });
  }
  function legacyCleanup() {
    var FLAG = NS + ':legacyCleanup';
    try { var prev = localStorage.getItem(FLAG); if (prev) return Promise.resolve(JSON.parse(prev)); } catch (e) {}
    var report = { at: new Date().toISOString(), droppedDatabases: [], deletedKeys: [], removedStorageKeys: [] };
    return listDBNames().then(function (names) {
      var jobs = LEGACY.dropDatabases.map(function (n) {
        if (names && names.indexOf(n) < 0) return Promise.resolve();
        return dropDB(n).then(function (ok) { if (ok) report.droppedDatabases.push(n); });
      });
      LEGACY.keyedDeletes.forEach(function (k) {
        if (!names || names.indexOf(k.db) < 0) return; // 不存在就别去打开（避免新建空库）
        jobs.push(deleteKey(k.db, k.store, k.key).then(function (f) { if (f) report.deletedKeys.push(k.db + ' → ' + k.key); }));
      });
      LEGACY.storageKeys.forEach(function (k) {
        try { if (localStorage.getItem(k) != null) { localStorage.removeItem(k); report.removedStorageKeys.push('localStorage:' + k); } } catch (e) {}
        try { if (sessionStorage.getItem(k) != null) { sessionStorage.removeItem(k); report.removedStorageKeys.push('sessionStorage:' + k); } } catch (e) {}
      });
      return Promise.all(jobs);
    }).then(function () {
      try { localStorage.setItem(FLAG, JSON.stringify(report)); } catch (e) {}
      return report;
    });
  }
  var legacyReady = legacyCleanup().catch(function (e) { return { error: String(e) }; });

  // ---------- 本地 OCR（Tesseract.js，英文，全部在手机浏览器里跑，不上传照片） ----------
  var tessP = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (tessP) return tessP;
    tessP = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
      s.onload = function () { res(window.Tesseract); };
      s.onerror = function () { tessP = null; rej(new Error('识别组件下载失败，请检查网络后再试')); };
      document.head.appendChild(s);
    });
    return tessP;
  }
  function fileToCanvas(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, target = Math.min(1600, Math.max(1000, w));
        var sc = target / w, c = document.createElement('canvas');
        c.width = Math.round(w * sc); c.height = Math.round(h * sc);
        var g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
        try { // 灰度 + 拉伸对比度
          var d = g.getImageData(0, 0, c.width, c.height), p = d.data, lo = 255, hi = 0, i, y;
          for (i = 0; i < p.length; i += 4) { y = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; p[i] = y; if (y < lo) lo = y; if (y > hi) hi = y; }
          var span = Math.max(1, hi - lo);
          for (i = 0; i < p.length; i += 4) { y = (p[i] - lo) * 255 / span; p[i] = p[i + 1] = p[i + 2] = y; }
          g.putImageData(d, 0, 0);
        } catch (e) {}
        URL.revokeObjectURL(url); res(c);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('这张照片打不开')); };
      img.src = url;
    });
  }
  function ocrFiles(files, onStatus) {
    files = Array.prototype.slice.call(files || []);
    var texts = [], worker;
    onStatus && onStatus('正在准备识别（第一次要下载识别组件，约 10MB，请稍等）…');
    return loadTesseract().then(function (T) { return T.createWorker('eng'); }).then(function (w) {
      worker = w;
      var chain = Promise.resolve();
      files.forEach(function (f, i) {
        chain = chain.then(function () { onStatus && onStatus('正在识别第 ' + (i + 1) + ' / ' + files.length + ' 张…'); return fileToCanvas(f); })
          .then(function (c) { return worker.recognize(c); })
          .then(function (r) { texts.push(r.data.text || ''); });
      });
      return chain;
    }).then(function () { return worker.terminate(); }).then(function () { return texts; })
      .catch(function (e) { if (worker) try { worker.terminate(); } catch (x) {} throw e; });
  }

  // ---------- 解析 ----------
  function lines(text) { return String(text || '').split(/\r?\n/).map(function (l) { return l.replace(/[|]/g, ' ').replace(/\s+/g, ' ').trim(); }).filter(Boolean); }
  var MONEY_RE = /(-\s*)?\$?\s?(\d{1,4})[.,](\d{2})(?!\d)(\s*-)?/g;
  function moneysIn(line) { var out = [], m; MONEY_RE.lastIndex = 0; while ((m = MONEY_RE.exec(line))) out.push({ v: parseFloat(m[2] + '.' + m[3]), neg: !!(m[1] || m[4]) }); return out; }

  // 待购价签：只要 商品代码 / 商品名称 / 当前价格。有折扣时记原价（规则沿用旧版 2026-10-18）。
  function parseTag(text) {
    var L = lines(text), code = '', ci = -1, name = [], i, m;
    for (i = 0; i < L.length; i++) {
      if (/\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2}/.test(L[i])) continue;
      m = L[i].match(/^(?:ITEM\s*(?:NO\.?|#)?\s*:?\s*|#\s*)?(\d{4,7})\b/i);
      if (m && !/[.,]\d{2}\b/.test(L[i].slice(0, m[0].length + 3))) { code = m[1]; ci = i; break; }
    }
    var STOP = /PRODUCT OF|MADE IN|PRICE PER|PRIX|SELL PRICE|INSTANT|SAVINGS|REGISTER|\bEXP|ECO ?FEE|^[•·*]/i;
    var start = ci >= 0 ? ci : -1;
    if (ci >= 0) { var rest = L[ci].replace(/^.*?\d{4,7}\b\s*/, ''); if (/[A-Za-z]{2,}/.test(rest)) name.push(rest); }
    for (i = start + 1; i < L.length && name.length < 3; i++) {
      if (STOP.test(L[i]) || moneysIn(L[i]).length) { if (name.length) break; else continue; }
      if (/[A-Za-z]{2,}/.test(L[i])) name.push(L[i].replace(/[^A-Za-z0-9 .,&'\/%+-]/g, '').trim()); else if (name.length) break;
    }
    var cands = [], disc = null, discIdx = -1;
    L.forEach(function (l, idx) {
      if (/ECO ?FEE|ECOFEE|PRICE PER|PRIX PAR|\bKG\b|\bLB\b|\/ ?100|\bEXP/i.test(l)) return;
      moneysIn(l).forEach(function (x) { if (x.neg) { if (disc == null) { disc = x.v; discIdx = idx; } } else cands.push({ v: x.v, idx: idx, reg: /REGISTER|CAISSE/i.test(l) }); });
    });
    var price = null;
    if (disc != null && cands.length) {
      for (var a = 0; a < cands.length && price == null; a++) for (var b = 0; b < cands.length; b++) if (a !== b && Math.abs(cands[a].v - cands[b].v - disc) < 0.015) { price = cands[a].v; break; }
      if (price == null) { var before = cands.filter(function (c) { return c.idx <= discIdx && !c.reg; }); if (before.length) price = before[before.length - 1].v; }
      if (price == null) price = Math.round((Math.max.apply(null, cands.map(function (c) { return c.v; })) + disc) * 100) / 100;
    } else if (cands.length) price = Math.max.apply(null, cands.map(function (c) { return c.v; }));
    return { item_code: code, item_name: name.join(' ').trim(), price: price == null ? '' : price.toFixed(2) };
  }

  // 已买小票（Costco Canada）：门店、日期、商品（下挂折扣、环保费/押金）、件数、小计、税、总计
  function parseReceipt(text) {
    var L = lines(text), r = { store: '', date: '', items: [], item_count: null, subtotal: null, tax: null, total: null }, taxFinal = false, d1 = '', d2 = '';
    L.forEach(function (l) {
      var u = l.toUpperCase(), ms = moneysIn(l), last = ms.length ? ms[ms.length - 1] : null, m;
      if (!d1 && (m = l.match(/(20\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/))) d1 = m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
      if (!d2 && (m = l.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/))) d2 = m[3] + '-' + pad(m[1]) + '-' + pad(m[2]);
      if (!r.store && (m = u.match(/^([A-Z][A-Z .'\-]{2,}?)\s*#\s*(\d{1,4})\b/)) && !/TOTAL|ITEM|INVOICE|MEMBER/.test(u)) { r.store = m[1].trim() + ' #' + m[2]; return; }
      if (/SUB\s*-?\s*TOTAL|SUBTOTAL|SUBTOTA/.test(u)) { if (last) r.subtotal = last.v; return; }
      if (/NUMBER OF ITEMS|ITEMS SOLD|TOTAL NUMBER/.test(u)) { m = u.match(/=\s*(\d{1,3})\b/) || u.match(/(\d{1,3})\s*$/); if (m) r.item_count = parseInt(m[1], 10); return; }
      if (/TOTAL\s*TAX/.test(u)) { if (last) { r.tax = last.v; taxFinal = true; } return; }
      if (/\b(TAX|GST|PST|HST)\b/.test(u) && !/TOTAL$/.test(u)) { if (last && !taxFinal) r.tax = Math.round(((r.tax || 0) + last.v) * 100) / 100; return; }
      if (/\bTOTAL\b|^\**\s*T0TAL/.test(u)) { if (last && !last.neg) r.total = last.v; return; }
      var prev = r.items[r.items.length - 1];
      if (/ENVIR\w*|ECO\s*FEE|DEPOS\w*|DEPAS\w*|CONSIGNE/.test(u) && last) {
        if (prev) prev.fees.push({ type: /DEP|CONSIGNE/.test(u) ? '押金' : '环保费', amount: last.v.toFixed(2) });
        return;
      }
      if (last && last.neg) {
        var target = prev; m = u.match(/\/\s*(\d{3,8})\b/);
        if (m) for (var k = r.items.length - 1; k >= 0; k--) if (r.items[k].item_code === m[1]) { target = r.items[k]; break; }
        if (target) target.discounts.push(last.v.toFixed(2));
        return;
      }
      m = l.replace(/^E\s+/, '').match(/^(\d{3,8})\s*([A-Za-z].*?)\s+\$?(\d{1,4})[.,](\d{2})\s*[A-Z]{0,2}$/);
      if (m) r.items.push({ item_code: m[1], item_name: m[2].trim(), price: (m[3] + '.' + m[4]), discounts: [], fees: [] });
    });
    r.date = d1 || d2;
    return r;
  }

  // 金额核对：商品(折后) + 环保费/押金 + 税 ≈ 总计
  function receiptCheck(rec) {
    var goods = 0, fees = 0, n = 0;
    rec.items.forEach(function (it) { var p = toNum(it.price) || 0; (it.discounts || []).forEach(function (d) { p -= Math.abs(toNum(d) || 0); }); goods += p; (it.fees || []).forEach(function (f) { fees += toNum(f.amount) || 0; }); n++; });
    goods = Math.round(goods * 100) / 100; fees = Math.round(fees * 100) / 100;
    var sub = Math.round((goods + fees) * 100) / 100, tax = toNum(rec.tax) || 0, calc = Math.round((sub + tax) * 100) / 100, total = toNum(rec.total);
    return { n: n, goods: goods, fees: fees, sub: sub, calc: calc, total: total, ok: total != null && Math.abs(calc - total) < 0.02 };
  }

  // ---------- 小工具：确认框、页面切换 ----------
  function confirmDialog(msg, okText) {
    return new Promise(function (res) {
      var d = document.createElement('div'); d.className = 'modal'; d.setAttribute('data-testid', 'modal');
      d.innerHTML = '<div class="box"><p>' + esc(msg) + '</p><div class="row2"><button class="big btn-white" data-testid="modal-cancel">取消</button><button class="big btn-red" data-testid="modal-ok">' + esc(okText || '确定') + '</button></div></div>';
      document.body.appendChild(d);
      d.querySelector('[data-testid=modal-cancel]').onclick = function () { d.remove(); res(false); };
      d.querySelector('[data-testid=modal-ok]').onclick = function () { d.remove(); res(true); };
    });
  }
  function show(view) { document.querySelectorAll('.view').forEach(function (s) { s.hidden = s.id !== 'v-' + view; }); window.scrollTo(0, 0); }

  var api = { NS: NS, DB_NAME: DB_NAME, LEGACY: LEGACY, $: $, esc: esc, toNum: toNum, money: money, fmtDT: fmtDT, today: today, DB: DB, legacyReady: legacyReady, ocrFiles: ocrFiles, parseTag: parseTag, parseReceipt: parseReceipt, receiptCheck: receiptCheck, confirmDialog: confirmDialog, show: show };
  window.__cpa = api;
  return api;
})();
