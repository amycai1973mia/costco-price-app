'use strict';
(function () {
  var C = window.CPA, $ = C.$, esc = C.esc;
  var draft = null; // {store,date,items:[{item_code,item_name,price,discounts:[],fees:[{type,amount}]}],item_count,subtotal,tax,total,source}
  var sort = { key: 'created_at', dir: -1 };

  function onFiles(input, source) {
    var files = input.files; if (!files || !files.length) return;
    var st = $('#ocrStatus'); st.classList.remove('err');
    var list = Array.prototype.slice.call(files); input.value = '';
    C.ocrFiles(list, function (m) { st.textContent = m; }).then(function (texts) {
      // 多张照片 = 同一张长小票分段拍：按顺序拼起来，只去掉接缝处完全重复的那一行
      var lines = [];
      texts.forEach(function (t) { var ls = t.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean); if (lines.length && ls.length && lines[lines.length - 1] === ls[0]) ls.shift(); lines = lines.concat(ls); });
      draft = C.parseReceipt(lines.join('\n')); draft.source = source; draft.raw = texts;
      st.textContent = '识别完成（' + texts.length + ' 张照片，认出 ' + draft.items.length + ' 件商品）。请核对。';
      openConfirm();
    }).catch(function (e) { st.classList.add('err'); st.textContent = '识别没成功：' + (e.message || e) + '\n可以改用「手工录入」。'; });
  }
  $('#inCamera').addEventListener('change', function () { onFiles(this, 'photo'); });
  $('#inAlbum').addEventListener('change', function () { onFiles(this, 'album'); });

  $('#btnManual').addEventListener('click', function () { var f = $('#manualForm'); f.hidden = !f.hidden; if (!f.hidden) { if (!$('#mDate').value) $('#mDate').value = C.today(); $('#mStore').focus(); } });
  $('#manualForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var it = { item_code: $('#mCode').value.trim(), item_name: $('#mName').value.trim(), price: $('#mPrice').value.trim(), discounts: [], fees: [] };
    if (!it.item_code && !it.item_name) { $('#mErr').textContent = '请至少填商品代码或商品名称。'; return; }
    $('#mErr').textContent = '';
    draft = { store: $('#mStore').value.trim(), date: $('#mDate').value, items: [it], item_count: null, subtotal: null, tax: null, total: null, source: 'manual' };
    openConfirm();
  });

  function openConfirm() {
    $('#cStore').value = draft.store || ''; $('#cDate').value = draft.date || '';
    $('#cCount').value = draft.item_count != null ? draft.item_count : '';
    $('#cSub').value = C.money(draft.subtotal); $('#cTax').value = C.money(draft.tax); $('#cTotal').value = C.money(draft.total);
    renderItems(); C.show('confirm');
  }
  function renderItems() {
    var box = $('#confirmList'); box.innerHTML = '';
    draft.items.forEach(function (it, i) {
      var d = document.createElement('div'); d.className = 'card'; d.setAttribute('data-testid', 'c-item');
      var h = '<div class="itemhead"><span>商品 ' + (i + 1) + '</span><button class="x" data-act="del" data-testid="c-del">删掉这件</button></div>' +
        '<div class="grid2"><div><label class="f">代码</label><input class="t" data-k="item_code" inputmode="numeric" data-testid="c-code" value="' + esc(it.item_code) + '"></div>' +
        '<div><label class="f">价格（$）</label><input class="t" data-k="price" inputmode="decimal" data-testid="c-price" value="' + esc(it.price) + '"></div></div>' +
        '<label class="f">名称</label><input class="t" data-k="item_name" data-testid="c-name" value="' + esc(it.item_name) + '">';
      it.discounts.forEach(function (v, j) { h += '<div class="disc" data-testid="c-disc"><span>折扣 −</span><input class="t" data-disc="' + j + '" inputmode="decimal" value="' + esc(v) + '"><button class="x" data-deldisc="' + j + '">✕</button></div>'; });
      it.fees.forEach(function (f, j) { h += '<div class="fee" data-testid="c-fee"><span>' + '<select class="t" data-feetype="' + j + '"><option' + (f.type === '环保费' ? ' selected' : '') + '>环保费</option><option' + (f.type === '押金' ? ' selected' : '') + '>押金</option></select></span><input class="t" data-fee="' + j + '" inputmode="decimal" value="' + esc(f.amount) + '"><button class="x" data-delfee="' + j + '">✕</button></div>'; });
      h += '<button class="small-btn" data-act="adddisc" data-testid="c-adddisc">＋ 折扣</button><button class="small-btn" data-act="addfee" data-testid="c-addfee">＋ 环保费/押金</button>';
      d.innerHTML = h;
      d.querySelectorAll('input[data-k]').forEach(function (inp) { inp.addEventListener('input', function () { it[inp.dataset.k] = inp.value; updateCheck(); }); });
      d.querySelectorAll('input[data-disc]').forEach(function (inp) { inp.addEventListener('input', function () { it.discounts[+inp.dataset.disc] = inp.value; updateCheck(); }); });
      d.querySelectorAll('input[data-fee]').forEach(function (inp) { inp.addEventListener('input', function () { it.fees[+inp.dataset.fee].amount = inp.value; updateCheck(); }); });
      d.querySelectorAll('select[data-feetype]').forEach(function (s) { s.addEventListener('change', function () { it.fees[+s.dataset.feetype].type = s.value; }); });
      d.querySelectorAll('[data-deldisc]').forEach(function (b) { b.addEventListener('click', function () { it.discounts.splice(+b.dataset.deldisc, 1); renderItems(); }); });
      d.querySelectorAll('[data-delfee]').forEach(function (b) { b.addEventListener('click', function () { it.fees.splice(+b.dataset.delfee, 1); renderItems(); }); });
      d.querySelector('[data-act=del]').addEventListener('click', function () { draft.items.splice(i, 1); renderItems(); });
      d.querySelector('[data-act=adddisc]').addEventListener('click', function () { it.discounts.push(''); renderItems(); });
      d.querySelector('[data-act=addfee]').addEventListener('click', function () { it.fees.push({ type: '环保费', amount: '' }); renderItems(); });
      box.appendChild(d);
    });
    if (!draft.items.length) box.innerHTML = '<p class="muted">还没有商品。点「再加一件商品」。</p>';
    updateCheck();
  }
  function readTotals() { return { item_count: $('#cCount').value === '' ? null : parseInt($('#cCount').value, 10), subtotal: C.toNum($('#cSub').value), tax: C.toNum($('#cTax').value), total: C.toNum($('#cTotal').value) }; }
  function updateCheck() {
    var t = readTotals(), k = C.receiptCheck({ items: draft.items, tax: t.tax, total: t.total }), el = $('#cCheck');
    var cnt = t.item_count == null ? k.n : t.item_count;
    var s = '商品 ' + k.n + ' 件' + (cnt !== k.n ? '（⚠ 小票写 ' + cnt + ' 件，对不上）' : '') + '\n商品折后 ' + k.goods.toFixed(2) + ' + 环保费/押金 ' + k.fees.toFixed(2) + ' = ' + k.sub.toFixed(2) + (t.subtotal != null ? '（小计 ' + t.subtotal.toFixed(2) + (Math.abs(t.subtotal - k.sub) < 0.02 ? ' ✓' : ' ⚠') + '）' : '') + '\n+ 税 ' + (t.tax || 0).toFixed(2) + ' = ' + k.calc.toFixed(2);
    if (k.total != null) s += k.ok ? '，和总计 ' + k.total.toFixed(2) + ' 一致 ✓' : '，和总计 ' + k.total.toFixed(2) + ' 差 ' + (k.total - k.calc).toFixed(2) + ' ⚠';
    el.textContent = s; el.className = 'check ' + (k.total == null ? '' : k.ok ? 'ok' : 'bad');
  }
  ['#cCount', '#cSub', '#cTax', '#cTotal'].forEach(function (s) { $(s).addEventListener('input', updateCheck); });
  $('#addItem').addEventListener('click', function () { draft.items.push({ item_code: '', item_name: '', price: '', discounts: [], fees: [] }); renderItems(); });
  $('#btnCancel').addEventListener('click', function () { draft = null; C.show('main'); });
  $('#btnSave').addEventListener('click', function () {
    var items = draft.items.filter(function (it) { return String(it.item_code || '').trim() || String(it.item_name || '').trim(); }).map(function (it) {
      return { item_code: String(it.item_code || '').trim(), item_name: String(it.item_name || '').trim(), price: C.toNum(it.price),
        discounts: it.discounts.map(C.toNum).filter(function (v) { return v != null; }).map(Math.abs),
        fees: it.fees.filter(function (f) { return C.toNum(f.amount) != null; }).map(function (f) { return { type: f.type, amount: C.toNum(f.amount) }; }) };
    });
    if (!items.length) { $('#cErr').textContent = '至少要有一件商品（填代码或名称）。'; return; }
    var t = readTotals();
    var rec = { store: $('#cStore').value.trim(), date: $('#cDate').value, items: items, item_count: t.item_count == null ? items.length : t.item_count, subtotal: t.subtotal, tax: t.tax, total: t.total, source: draft.source || 'manual', created_at: new Date().toISOString() };
    $('#cErr').textContent = '';
    C.DB.addMany('receipts', [rec]).then(function () {
      draft = null; $('#manualForm').reset(); $('#manualForm').hidden = true; $('#ocrStatus').textContent = '';
      $('[data-testid=done-msg]').innerHTML = '✅ 已入库 1 张小票，共 ' + items.length + ' 件商品';
      C.show('done');
    }).catch(function (e) { $('#cErr').textContent = '入库失败：' + (e.message || e); });
  });
  $('#doneMore').addEventListener('click', function () { C.show('main'); });
  $('#doneQuery').addEventListener('click', openQuery);
  $('#btnQuery').addEventListener('click', openQuery);
  $('#qBack').addEventListener('click', function () { C.show('main'); });

  var rows = [];
  function openQuery() {
    C.show('query');
    return C.DB.all('receipts').then(function (recs) {
      rows = [];
      recs.forEach(function (r) { r.items.forEach(function (it, idx) { rows.push({ rid: r.id, idx: idx, rec: r, date: r.date || '', store: r.store || '', item_code: it.item_code, item_name: it.item_name, price: it.price, disc: (it.discounts || []).reduce(function (a, b) { return a + b; }, 0), fee: (it.fees || []).reduce(function (a, f) { return a + (f.amount || 0); }, 0), created_at: r.created_at }); }); });
      renderQuery();
    });
  }
  var QF = ['#qKw', '#qPmin', '#qPmax', '#qDfrom', '#qDto', '#qCfrom', '#qCto'];
  QF.forEach(function (s) { $(s).addEventListener('input', renderQuery); $(s).addEventListener('change', renderQuery); });
  $('#qClear').addEventListener('click', function () { QF.forEach(function (s) { $(s).value = ''; }); renderQuery(); });
  var LABEL = { date: '购买日期', price: '价格', created_at: '录入日期' };
  document.querySelectorAll('th.sortable').forEach(function (th) {
    th.addEventListener('click', function () { var k = th.dataset.sort; sort = sort.key === k ? { key: k, dir: -sort.dir } : { key: k, dir: k === 'price' ? 1 : -1 }; renderQuery(); });
  });
  function renderQuery() {
    var kw = $('#qKw').value.trim().toLowerCase(), pmin = C.toNum($('#qPmin').value), pmax = C.toNum($('#qPmax').value), df = $('#qDfrom').value, dt = $('#qDto').value, cf = $('#qCfrom').value, ct = $('#qCto').value;
    var list = rows.filter(function (r) {
      if (kw && (r.item_name + ' ' + r.item_code + ' ' + r.store).toLowerCase().indexOf(kw) < 0) return false;
      if (pmin != null && !(r.price != null && r.price >= pmin)) return false;
      if (pmax != null && !(r.price != null && r.price <= pmax)) return false;
      if (df && !(r.date && r.date >= df)) return false; if (dt && !(r.date && r.date <= dt)) return false;
      var c = C.fmtDT(r.created_at).slice(0, 10); if (cf && c < cf) return false; if (ct && c > ct) return false;
      return true;
    });
    list.sort(function (a, b) {
      var x = a[sort.key], y = b[sort.key];
      if ((x == null || x === '') && (y == null || y === '')) return 0; if (x == null || x === '') return 1; if (y == null || y === '') return -1;
      return (x < y ? -1 : x > y ? 1 : (a.rid - b.rid || a.idx - b.idx)) * sort.dir;
    });
    document.querySelectorAll('th.sortable').forEach(function (th) { th.textContent = LABEL[th.dataset.sort] + (sort.key === th.dataset.sort ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''); });
    $('#qCount').textContent = '共 ' + list.length + ' 行商品' + (list.length !== rows.length ? '（全部 ' + rows.length + ' 行）' : '');
    var tb = $('#qBody'); tb.innerHTML = '';
    list.forEach(function (r) {
      var tr = document.createElement('tr'); tr.setAttribute('data-testid', 'q-row');
      tr.innerHTML = '<td><button class="minus" aria-label="删除" data-testid="q-del">−</button></td><td>' + esc(r.date) + '</td><td>' + esc(r.store) + '</td><td>' + esc(r.item_code) + '</td><td class="nm">' + esc(r.item_name) + '</td><td class="num">' + esc(C.money(r.price)) + '</td><td class="num" style="color:#c2185b">' + (r.disc ? '−' + r.disc.toFixed(2) : '') + '</td><td class="num" style="color:#3d5875">' + (r.fee ? r.fee.toFixed(2) : '') + '</td><td>' + esc(C.fmtDT(r.created_at)) + '</td>';
      tr.querySelector('.minus').addEventListener('click', function () {
        C.confirmDialog('确定删除这一行商品？\n' + (r.date || '') + ' ' + (r.item_code || '') + ' ' + (r.item_name || '') + ' $' + C.money(r.price), '确定删除').then(function (ok) {
          if (!ok) return;
          var rec = r.rec; rec.items.splice(r.idx, 1);
          var p = rec.items.length ? (rec.item_count = rec.items.length, C.DB.put('receipts', rec)) : C.DB.del('receipts', rec.id);
          p.then(openQuery);
        });
      });
      tb.appendChild(tr);
    });
    if (!list.length) tb.innerHTML = '<tr><td colspan="9" class="muted">没有符合条件的小票商品。</td></tr>';
  }
  window.__cpaPage = { openQuery: openQuery, draft: function () { return draft; } };
})();
