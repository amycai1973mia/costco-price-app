'use strict';
(function () {
  var C = window.CPA, $ = C.$, esc = C.esc;
  var draft = [];
  var sort = { key: 'created_at', dir: -1 };

  function onFiles(input, source) {
    var files = input.files; if (!files || !files.length) return;
    var st = $('#ocrStatus'); st.classList.remove('err');
    var list = Array.prototype.slice.call(files); input.value = '';
    C.ocrFiles(list, function (m) { st.textContent = m; }).then(function (texts) {
      draft = texts.map(function (t) { var p = C.parseTag(t); p.source = source; p.raw = t; return p; });
      st.textContent = '识别完成，共 ' + draft.length + ' 张。请核对。';
      renderConfirm(); C.show('confirm');
    }).catch(function (e) { st.classList.add('err'); st.textContent = '识别没成功：' + (e.message || e) + '\n可以改用「手工录入」。'; });
  }
  $('#inCamera').addEventListener('change', function () { onFiles(this, 'photo'); });
  $('#inAlbum').addEventListener('change', function () { onFiles(this, 'album'); });

  $('#btnManual').addEventListener('click', function () { var f = $('#manualForm'); f.hidden = !f.hidden; if (!f.hidden) $('#mCode').focus(); });
  $('#manualForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var it = { item_code: $('#mCode').value.trim(), item_name: $('#mName').value.trim(), price: $('#mPrice').value.trim(), source: 'manual' };
    if (!it.item_code && !it.item_name) { $('#mErr').textContent = '请至少填商品代码或商品名称。'; return; }
    $('#mErr').textContent = '';
    draft = [it]; renderConfirm(); C.show('confirm');
  });

  function renderConfirm() {
    var box = $('#confirmList'); box.innerHTML = '';
    draft.forEach(function (it, i) {
      var d = document.createElement('div'); d.className = 'card'; d.setAttribute('data-testid', 'c-item');
      d.innerHTML = '<div class="itemhead"><span>第 ' + (i + 1) + ' 条' + (it.source === 'manual' ? '（手工）' : '（识别）') + '</span><button class="x" data-testid="c-del">删掉这条</button></div>' +
        '<label class="f">商品代码（Item #）</label><input class="t" data-k="item_code" inputmode="numeric" data-testid="c-code" value="' + esc(it.item_code) + '">' +
        '<label class="f">商品名称</label><input class="t" data-k="item_name" data-testid="c-name" value="' + esc(it.item_name) + '">' +
        '<label class="f">当前价格（$）</label><input class="t" data-k="price" inputmode="decimal" data-testid="c-price" value="' + esc(it.price) + '">';
      d.querySelectorAll('input').forEach(function (inp) { inp.addEventListener('input', function () { it[inp.dataset.k] = inp.value; }); });
      d.querySelector('.x').addEventListener('click', function () { draft.splice(i, 1); renderConfirm(); });
      box.appendChild(d);
    });
    if (!draft.length) box.innerHTML = '<p class="muted">没有要入库的条目了。可以点「再加一条」，或者取消。</p>';
  }
  $('#addRow').addEventListener('click', function () { draft.push({ item_code: '', item_name: '', price: '', source: 'manual' }); renderConfirm(); });
  $('#btnCancel').addEventListener('click', function () { draft = []; C.show('main'); });
  $('#btnSave').addEventListener('click', function () {
    var now = new Date().toISOString(), recs = [], bad = 0;
    draft.forEach(function (it) {
      var code = String(it.item_code || '').trim(), name = String(it.item_name || '').trim();
      if (!code && !name) { bad++; return; }
      recs.push({ item_code: code, item_name: name, price: C.toNum(it.price), source: it.source || 'manual', created_at: now });
    });
    if (!recs.length) { $('#cErr').textContent = '每条至少要有商品代码或商品名称。'; return; }
    $('#cErr').textContent = '';
    C.DB.addMany('wishlist', recs).then(function () {
      draft = []; $('#manualForm').reset(); $('#manualForm').hidden = true; $('#ocrStatus').textContent = '';
      $('[data-testid=done-msg]').innerHTML = '✅ 已加入 ' + recs.length + ' 条待购' + (bad ? '<br><span class="muted">（有 ' + bad + ' 条空的没加）</span>' : '');
      C.show('done');
    }).catch(function (e) { $('#cErr').textContent = '入库失败：' + (e.message || e); });
  });
  $('#doneMore').addEventListener('click', function () { C.show('main'); });
  $('#doneQuery').addEventListener('click', openQuery);
  $('#btnQuery').addEventListener('click', openQuery);
  $('#qBack').addEventListener('click', function () { C.show('main'); });

  var all = [];
  function openQuery() { C.show('query'); return C.DB.all('wishlist').then(function (r) { all = r; renderQuery(); }); }
  ['#qKw', '#qPmin', '#qPmax', '#qDfrom', '#qDto'].forEach(function (s) { $(s).addEventListener('input', renderQuery); $(s).addEventListener('change', renderQuery); });
  $('#qClear').addEventListener('click', function () { ['#qKw', '#qPmin', '#qPmax', '#qDfrom', '#qDto'].forEach(function (s) { $(s).value = ''; }); renderQuery(); });
  document.querySelectorAll('th.sortable').forEach(function (th) {
    th.addEventListener('click', function () { var k = th.dataset.sort; sort = sort.key === k ? { key: k, dir: -sort.dir } : { key: k, dir: k === 'price' ? 1 : -1 }; renderQuery(); });
  });
  function renderQuery() {
    var kw = $('#qKw').value.trim().toLowerCase(), pmin = C.toNum($('#qPmin').value), pmax = C.toNum($('#qPmax').value), df = $('#qDfrom').value, dt = $('#qDto').value;
    var rows = all.filter(function (r) {
      if (kw && (String(r.item_name || '') + ' ' + String(r.item_code || '')).toLowerCase().indexOf(kw) < 0) return false;
      if (pmin != null && !(r.price != null && r.price >= pmin)) return false;
      if (pmax != null && !(r.price != null && r.price <= pmax)) return false;
      var d = C.fmtDT(r.created_at).slice(0, 10);
      if (df && d < df) return false; if (dt && d > dt) return false;
      return true;
    });
    rows.sort(function (a, b) {
      var x = a[sort.key], y = b[sort.key];
      if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : (a.id - b.id)) * sort.dir;
    });
    document.querySelectorAll('th.sortable').forEach(function (th) { var base = th.dataset.sort === 'price' ? '价格' : '录入日期'; th.textContent = base + (sort.key === th.dataset.sort ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''); });
    $('#qCount').textContent = '共 ' + rows.length + ' 条' + (rows.length !== all.length ? '（全部 ' + all.length + ' 条）' : '');
    var tb = $('#qBody'); tb.innerHTML = '';
    rows.forEach(function (r) {
      var tr = document.createElement('tr'); tr.setAttribute('data-testid', 'q-row'); tr.dataset.id = r.id;
      tr.innerHTML = '<td><button class="minus" aria-label="删除" data-testid="q-del">−</button></td><td>' + esc(C.fmtDT(r.created_at)) + '</td><td>' + esc(r.item_code) + '</td><td class="nm">' + esc(r.item_name) + '</td><td class="num">' + esc(C.money(r.price)) + '</td>';
      tr.querySelector('.minus').addEventListener('click', function () {
        C.confirmDialog('确定删除这条待购？\n' + (r.item_code || '') + ' ' + (r.item_name || '') + ' $' + C.money(r.price), '确定删除').then(function (ok) {
          if (!ok) return; C.DB.del('wishlist', r.id).then(openQuery);
        });
      });
      tb.appendChild(tr);
    });
    if (!rows.length) tb.innerHTML = '<tr><td colspan="5" class="muted">没有符合条件的待购。</td></tr>';
  }
  window.__cpaPage = { openQuery: openQuery, draft: function () { return draft; } };
})();
