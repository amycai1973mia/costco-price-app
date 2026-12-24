// Mini Cost 本地回归：4 张真实小票 + 调价验收。读取 /workspace/mini-cost-plan/real_receipts_2w.json
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { parseReceipt, dedupeMergeParts } = require(path.join(root, 'docs/parser.js'));

const ctx = { window: {}, localStorage: { _d: {}, getItem(k){ return this._d[k] ?? null; }, setItem(k,v){ this._d[k]=String(v); }, removeItem(k){ delete this._d[k]; } } };
ctx.window.localStorage = ctx.localStorage;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'docs/mini-cost.js'), 'utf8'), ctx);
const MC = ctx.window.MiniCost;

const data = JSON.parse(fs.readFileSync('/workspace/mini-cost-plan/real_receipts_2w.json', 'utf8'));
let fail = 0;
const rows = [];
function ok(name, cond, extra) {
  rows.push((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' | ' + extra : ''));
  if (!cond) fail++;
}
const r2 = n => Math.round(Number(n) * 100) / 100;

const samples = MC.testReceipts();
const byId = Object.fromEntries(samples.map(r => [r.id, r]));
const four = data.receipts_entered_in_window;

function appItems(rec) { return MC.productRows(rec); }

for (const src of four) {
  const id = 'test-' + src.purchase_date.slice(5).replace('-', '');
  const rec = byId[id];
  ok(src.purchase_date + ' 样例存在', !!rec, id);
  if (!rec) continue;
  ok(src.purchase_date + ' 门店 ' + src.store_code, String(rec.store_code) === String(src.store_code));
  ok(src.purchase_date + ' 日期', rec.purchase_date === src.purchase_date);
  ok(src.purchase_date + ' 发票 ' + src.invoice_number, String(rec.invoice_number) === String(src.invoice_number));
  const items = appItems(rec);
  ok(src.purchase_date + ' 件数 ' + src.item_count, items.length === src.item_count && Number(rec.item_count) === src.item_count, 'rows=' + items.length);
  ok(src.purchase_date + ' 货号顺序', items.map(i => i.item_code).join(',') === src.items.map(i => i.code).join(','), items.map(i => i.item_code).join(','));
  const nets = items.map(i => MC.netPaid(i));
  const expNets = src.items.map(i => i.net_paid);
  ok(src.purchase_date + ' 折后实付', nets.join(',') === expNets.map(n => r2(n)).join(','), nets.join(','));
  ok(src.purchase_date + ' 总计 ' + src.total, Math.abs(Number(rec.total) - Number(src.total)) < 0.001);
  for (let i = 0; i < src.items.length; i++) {
    const fees = (src.items[i].fees || []).map(f => f.amount).join(',');
    const got = (items[i].attached_fees || []).map(f => f.amount).join(',');
    if (fees || got) ok(src.purchase_date + ' ' + src.items[i].code + ' 费用挂在商品下且不是折扣', fees === got && !(items[i].discount && Number(items[i].discount) < 0 && fees), 'fees=' + got);
    if (src.items[i].discount) {
      const d = Math.abs(Number(items[i].discount) || 0);
      ok(src.purchase_date + ' ' + src.items[i].code + ' 折扣 ' + src.items[i].discount, Math.abs(d - src.items[i].discount) < 0.001);
    }
  }
}

const r1211 = byId['test-1211'];
const rev = MC.reviewReceipt(r1211);
ok('12/11 标待核', rev.needs_review === true, rev.reasons.join('; '));
ok('12/11 差额是 $0.30', rev.reasons.some(x => x.includes('0.30')), rev.reasons.join('; '));
ok('12/11 不改原始总计 101.95', r1211.total === 101.95 && r1211.subtotal === 90.93);
ok('12/11 短货号 84、669 保留', appItems(r1211).some(i => i.item_code === '84') && appItems(r1211).some(i => i.item_code === '669'));

for (const id of ['test-1215', 'test-1219', 'test-1224']) {
  const rv = MC.reviewReceipt(byId[id]);
  ok(id + ' 金额闭合，不标待核', rv.needs_review === false, rv.reasons.join('; '));
}

const pizzas = appItems(byId['test-1224']).filter(i => i.item_code === '2392786');
ok('12/24 两行披萨都保留', pizzas.length === 2 && pizzas.every(p => Math.abs(MC.netPaid(p) - 13.99) < 0.001), 'n=' + pizzas.length);
ok('12/24 两笔折扣各 4.00', pizzas.every(p => Math.abs(Math.abs(Number(p.discount)) - 4) < 0.001));

// 12/15 金标准 OCR 回归仍通过
const dir = path.join(root, 'tests/fixtures');
const gold = JSON.parse(fs.readFileSync(path.join(dir, 'receipt-2026-12-15-pocomo-gold.json'), 'utf8'));
for (const f of fs.readdirSync(dir).filter(f => f.startsWith('receipt-2026-12-15-pocomo-tesseract-'))) {
  const lines = fs.readFileSync(path.join(dir, f), 'utf8').split(/\n/).map(s => s.trim()).filter(Boolean).map(t => ({ text: t, conf: 0.8 }));
  const parsed = dedupeMergeParts([parseReceipt(lines)]);
  const prods = parsed.items.filter(i => !i.is_discount);
  ok('12/15 金标准 ' + f + ' 7 件 / 141.57', parsed.product_count === 7 && parsed.total === 141.57 && parsed.subtotal === 136.53);
  ok('12/15 金标准 ' + f + ' 折扣 17.00', parsed.total_discount === 17 && parsed.discounts_sum === 17 && parsed.discount_count === 3);
  ok('12/15 金标准 ' + f + ' 价格', prods.map(p => p.price).join() === gold.products.map(p => p.price).join());
}

const sales = MC.testSales();
const asOf = '2026-12-24';
const all = MC.classifyReceipts(samples, sales, asOf);

const adj1204 = all.adjustments.filter(a => a.receipt_id === 'test-1204' && a.item_code === '2392786');
ok('12/04 披萨 30 天内可调价，可退 5.00', adj1204.length === 1 && Math.abs(adj1204[0].refund - 5) < 0.001 && adj1204[0].deadline === '2027-01-03', JSON.stringify(adj1204[0] || null));
ok('12/04 不进退货重买', !all.returnRebuy.some(a => a.receipt_id === 'test-1204'));

const rb1008 = all.returnRebuy.filter(a => a.receipt_id === 'test-1008' && a.item_code === '2392786');
ok('10/08 披萨只进 31–90 天退货重买，差价 4.50', rb1008.length === 1 && Math.abs(rb1008[0].refund - 4.5) < 0.001 && rb1008[0].deadline === '2027-01-06', JSON.stringify(rb1008[0] || null));
ok('10/08 不进 30 天调价', !all.adjustments.some(a => a.receipt_id === 'test-1008'));

const p1224 = [...all.adjustments, ...all.returnRebuy].filter(a => a.receipt_id === 'test-1224' && a.item_code === '2392786');
ok('12/24 披萨已是折后 13.99，不调价', p1224.length === 0, 'hits=' + p1224.length);

const pepsi = [...all.adjustments, ...all.returnRebuy, ...all.skipped].filter(a => a.item_code === '310052');
ok('Pepsi 310052 不配 310062', pepsi.length === 1 && pepsi[0].matched === false && pepsi[0].kind === 'none', JSON.stringify(pepsi[0] || null));

const loin97 = all.adjustments.filter(a => a.item_code === '31097');
const loin98 = [...all.adjustments, ...all.returnRebuy].filter(a => a.item_code === '31098');
ok('Pork Loin 31097 可按自己的货号匹配', loin97.length === 1 && loin97[0].receipt_id === 'test-1215', JSON.stringify(loin97[0] || null));
ok('Pork Loin 31098 不误配 31097', loin98.length === 0 && all.skipped.some(a => a.item_code === '31098' && a.matched === false));

for (const code of ['1774179', '2446056', '31098']) {
  const hit = [...all.adjustments, ...all.returnRebuy].filter(a => a.item_code === code);
  ok('结账已扣优惠 ' + code + ' 现价不更低则不调', hit.length === 0);
}

// 门店 + 日期 + 发票号去重
const sep12 = { id: 'old-203511', store_code: '255', purchase_date: '2026-09-12', invoice_number: '203511', items: [] };
const dec11 = { ...r1211 };
const kept = MC.dedupeReceipts([sep12, dec11]);
ok('发票号 203511 跨日期不去重', kept.length === 2);
const dupSame = MC.dedupeReceipts([dec11, { ...dec11, id: 'copy' }]);
ok('同门店+同日期+同发票号去重', dupSame.length === 1);
const otherStore = MC.dedupeReceipts([dec11, { ...dec11, id: 'other', store_code: '259' }]);
ok('同发票号不同门店不去重', otherStore.length === 2);
ok('isDuplicateReceipt 只认同门店同日期同发票', MC.isDuplicateReceipt(dec11, sep12) === false && MC.isDuplicateReceipt(dec11, { ...dec11 }) === true);

// 同一张票两行同品不被去重函数删掉
ok('去重小票不会删掉票内两行披萨', appItems(MC.dedupeReceipts([byId['test-1224']])[0]).filter(i => i.item_code === '2392786').length === 2);

// 边界：第 30 天仍调价，第 31 天进退货重买
const day30 = MC.classifyItem({ id: 'd30', store_code: '1', purchase_date: '2026-11-24', invoice_number: '1' }, { item_code: '2392786', item_name: 'PIZZA SINGLE', price: 18.99 }, sales, '2026-12-24');
const day31 = MC.classifyItem({ id: 'd31', store_code: '1', purchase_date: '2026-11-23', invoice_number: '1' }, { item_code: '2392786', item_name: 'PIZZA SINGLE', price: 18.99 }, sales, '2026-12-24');
ok('购买后第 30 天仍是调价', day30.kind === 'adjustment', day30.kind + ' days=' + day30.days);
ok('购买后第 31 天是退货重买', day31.kind === 'return_rebuy', day31.kind + ' days=' + day31.days);

const names = ['index.html', 'home.html', 'wishlist.html', 'i18n.js', 'firebase-app.js'];
for (const f of names) {
  const t = fs.readFileSync(path.join(root, 'docs', f), 'utf8');
  ok(f + ' 不再出现旧产品名 Costco 价格调整', !t.includes('Costco 价格调整') && !t.includes('Costco Price Adjust'));
}
ok('index.html 标题 Mini Cost', fs.readFileSync(path.join(root, 'docs/index.html'), 'utf8').includes('<title>Mini Cost</title>'));
ok('登录文案 Mini Cost', fs.readFileSync(path.join(root, 'docs/firebase-app.js'), 'utf8').includes('登录 Mini Cost'));
ok('Google 登录仍在，没有邮箱密码注册', /signInWithPopup/.test(fs.readFileSync(path.join(root, 'docs/firebase-app.js'), 'utf8')) && !/createUserWithEmailAndPassword/.test(fs.readFileSync(path.join(root, 'docs/firebase-app.js'), 'utf8')));
ok('静态资源是相对路径', !/src="\//.test(fs.readFileSync(path.join(root, 'docs/index.html'), 'utf8')) && fs.readFileSync(path.join(root, 'docs/index.html'), 'utf8').includes('src="mini-cost.js"'));

console.log(rows.join('\n'));
console.log(fail ? 'FAILED ' + fail : 'ALL PASS ' + rows.length);
process.exit(fail ? 1 : 0);
