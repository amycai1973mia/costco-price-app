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
ok('12/11 小计 97.80 金额闭合，不标待核', rev.needs_review === false && Number(r1211.subtotal) === 97.80, rev.reasons.join('; '));
ok('12/11 校验集小计已改为 97.80', Number(four[0].subtotal) === 97.80, String(four[0].subtotal));
ok('12/11 不改原始总计 101.95', r1211.total === 101.95 && Number(r1211.subtotal) === 97.80);
const synthetic = {
  id: 'synthetic-030', store_code: '255', purchase_date: '2026-12-11', invoice_number: '999001', item_count: 2,
  subtotal: 20.00, tax: 1.00, total: 21.00,
  items: [
    { item_code: '1', item_name: 'A', price: 10.15, discount: '', attached_fees: [] },
    { item_code: '2', item_name: 'B', price: 10.15, discount: '', attached_fees: [] }
  ]
};
const synBefore = JSON.stringify(synthetic);
const synRev = MC.reviewReceipt(synthetic);
ok('合成小票小计差 $0.30 标待核', synRev.needs_review === true && synRev.reasons.some(x => x.includes('0.30')), synRev.reasons.join('; '));
ok('合成小票待核不改原数', JSON.stringify(synthetic) === synBefore && synthetic.subtotal === 20.00);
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
ok('默认样例不再给 31097 虚设现价', loin97.length === 0);
ok('默认 30 天可调价只有 12/04 披萨 1 项', all.adjustments.length === 1 && all.adjustments[0].receipt_id === 'test-1204' && Math.abs(all.adjustments[0].refund - 5) < 0.001, JSON.stringify(all.adjustments.map(a => a.receipt_id + ':' + a.item_code + ':' + a.refund)));
const isolatedSales = [{ item_code: '31097', item_name: 'PORK LOIN', current_price: 15.72 }];
const isolated = MC.classifyReceipts(samples, isolatedSales, asOf);
ok('Pork Loin 31097 可按自己的货号匹配', isolated.adjustments.some(a => a.item_code === '31097' && a.receipt_id === 'test-1215'));
ok('Pork Loin 31098 不误配 31097', !isolated.adjustments.some(a => a.item_code === '31098') && !isolated.returnRebuy.some(a => a.item_code === '31098') && isolated.skipped.some(a => a.item_code === '31098' && a.matched === false));
ok('Pepsi 样例现价 13.99', sales.some(x => x.item_code === '310062' && Number(x.current_price) === 13.99));
ok('披萨样例来源 official', sales.some(x => x.item_code === '2392786' && x.source === 'official'));
ok('来源文案三种', MC.sourceLabel('official') === '官网优惠' && MC.sourceLabel('in_store') === '店内实拍' && MC.sourceLabel('community') === '网友分享');
ok('尾数 .97 清仓特价', MC.priceEndingLabel(12.97) === '清仓特价');
ok('尾数 .00 门店清货', MC.priceEndingLabel(8) === '门店清货');
ok('尾数 .99 无清仓标签', MC.priceEndingLabel(13.99) === '');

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


// 优惠有效期
const pizzaSale = [{ item_code: '2392786', item_name: 'PIZZA SINGLE', current_price: 13.99, sale_from: '2026-12-21', sale_to: '2027-01-17', source: 'official' }];
const ended = MC.classifyItem({ id: 'e', store_code: '548', purchase_date: '2026-12-04', invoice_number: '1' }, { item_code: '2392786', item_name: 'PIZZA SINGLE', price: 18.99 }, pizzaSale, '2027-01-18');
ok('优惠已结束不能调价', ended.kind === 'none' && ended.reason === 'sale_ended' && ended.reason_text === '优惠已结束，截止 2027-01-17', JSON.stringify(ended));
const notStarted = MC.classifyItem({ id: 'n', store_code: '548', purchase_date: '2026-12-04', invoice_number: '1' }, { item_code: '2392786', item_name: 'PIZZA SINGLE', price: 18.99 }, pizzaSale, '2026-12-20');
ok('优惠未开始不能调价', notStarted.kind === 'none' && notStarted.reason === 'sale_not_started' && notStarted.reason_text === '优惠未开始，2026-12-21 起', JSON.stringify(notStarted));
const rebuyEnded = MC.classifyItem({ id: 'r', store_code: '255', purchase_date: '2026-10-08', invoice_number: '1' }, { item_code: '2392786', item_name: 'PIZZA SINGLE', price: 18.49 }, pizzaSale, '2027-01-18');
ok('优惠已结束时 31–90 天也不进退货重买', rebuyEnded.kind === 'none' && rebuyEnded.reason === 'sale_ended', JSON.stringify(rebuyEnded));
const shortSale = [{ item_code: '2392786', current_price: 13.99, sale_from: '2026-12-21', sale_to: '2026-12-28' }];
const minAdj = MC.classifyItem({ id: 'm', store_code: '548', purchase_date: '2026-12-04', invoice_number: '1' }, { item_code: '2392786', price: 18.99 }, shortSale, '2026-12-24');
ok('调价截止日取 min(购买+30天, sale_to)', minAdj.kind === 'adjustment' && minAdj.deadline === '2026-12-28', JSON.stringify(minAdj));
const shortReturn = [{ item_code: '2392786', current_price: 13.99, sale_to: '2026-12-30' }];
const minRet = MC.classifyItem({ id: 'mr', store_code: '255', purchase_date: '2026-10-08', invoice_number: '1' }, { item_code: '2392786', price: 18.49 }, shortReturn, '2026-12-24');
ok('退货重买截止日取 min(购买+90天, sale_to)', minRet.kind === 'return_rebuy' && minRet.deadline === '2026-12-30', JSON.stringify(minRet));
ok('12/04 截止日仍是购买+30天，因为早于 sale_to', adj1204[0] && adj1204[0].deadline === '2027-01-03');

const invLines = fs.readFileSync(path.join(dir, 'receipt-2026-12-15-pocomo-tesseract-A4.txt'), 'utf8').split(/\n/).map(s => s.trim()).filter(Boolean).map(t => ({ text: t, conf: 0.8 }));
const invParsed = dedupeMergeParts([parseReceipt(invLines)]);
ok('解析保存发票号 202179', String(invParsed.invoice_number) === '202179', String(invParsed.invoice_number));
ok('collectReceipt 保存 invoice_number', fs.readFileSync(path.join(root, 'docs/index.html'), 'utf8').includes('invoice_number:_parsedInvoice'));

const AI = MC.aiReceiptParser;
ok('aiReceiptParser 接口齐全', AI && ['getConfig','saveConfig','clearConfig','isReady','parseReceiptImage'].every(k => typeof AI[k] === 'function'));
AI.clearConfig();
ok('AI 未配置状态', AI.status() === '未配置' && AI.isReady() === false, AI.status());
AI.saveConfig({ enabled: false, endpoint: 'https://example.test/ai', apiKey: 'secret-test-key' });
const saved = AI.getConfig();
ok('AI 配置可保存并读取', saved.endpoint === 'https://example.test/ai' && saved.apiKey === 'secret-test-key' && saved.enabled === false);
ok('AI 已配置但未启用', AI.status() === '已配置，等待启用' && AI.isReady() === false, AI.status());
AI.saveConfig({ enabled: true, endpoint: 'https://example.test/ai', apiKey: 'secret-test-key' });
ok('AI 已启用', AI.status() === '已启用' && AI.isReady() === true, AI.status());
const reserved = await AI.parseReceiptImage('data:image/png;base64,xx');
ok('AI 已启用但仍是预留，不假装识别', reserved && reserved.ok === false && reserved.reason === 'not_implemented');
AI.clearConfig();
ok('AI 清空后回到未配置', AI.status() === '未配置' && AI.getConfig().apiKey === '' && AI.getConfig().endpoint === '');
const notReady = await AI.parseReceiptImage(null);
ok('AI 未配置时 parse 返回预留提示', notReady && notReady.ok === false && notReady.message === 'AI 模块已预留，配置 API 后即可使用');

function parseLines(arr){ return parseReceipt(arr.map(t=>({text:t,conf:0.9}))); }
function prodOf(r){ return (r.items||[]).filter(i=>!i.is_discount); }
{
  const r=parseLines(['1774179 DWNY LT OCN 24.99','-4.00','2446056 SCOTTIES 27.99','- 4.00','31097 PORK LOIN 23.72','4.00-','326031 CHICKEN STRP 16.99','5.00-GP','15071 KS COFFEE 29.99','-$3.50']);
  const ps=prodOf(r);
  ok('负数 -4.00 第一轮归为折扣并挂上一件', ps.length===5 && Math.abs(Number(ps[0].discount))===4, 'n='+ps.length+' d='+ps[0].discount);
  ok('负数 - 4.00 归为折扣', Math.abs(Number(ps[1].discount))===4, String(ps[1].discount));
  ok('负数 4.00- 归为折扣', Math.abs(Number(ps[2].discount))===4, String(ps[2].discount));
  ok('负数 5.00-GP 归为折扣', Math.abs(Number(ps[3].discount))===5, String(ps[3].discount));
  ok('负数 -$3.50 归为折扣', Math.abs(Number(ps[4].discount))===3.5, String(ps[4].discount));
  ok('负数折扣不当商品', ps.every(p=>p.item_name!=='折扣'));
}
{
  const r=parseLines(['1774179 DWNY LT OCN 24.99','O0@39#2?9 5.00-GP','2446056 SCOTTIES 27.99','x!#? -4.00','31097 PORK LOIN 23.72','??a9/1774179 5.00-','TOTAL DISCOUNT(S) 14.00']);
  const ps=prodOf(r);
  ok('乱码前缀折扣不报错且 3 件商品', ps.length===3, 'n='+ps.length);
  ok('乱码前缀 5.00 挂到 Downy', Math.abs(Number(ps[0].discount))===5, String(ps[0].discount));
  ok('乱码前缀 -4.00 挂到 Scotties', Math.abs(Number(ps[1].discount))===4, String(ps[1].discount));
  ok('乱码前缀保留 /1774179 并挂 5.00', Math.abs(Number(ps[2].discount))===5 && String(ps[2].discount_for||((ps[2].discounts||[])[0]||{}).ref||'')==='1774179', JSON.stringify({d:ps[2].discount,for:ps[2].discount_for,ds:ps[2].discounts}));
  ok('乱码折扣金额参与 TOTAL DISCOUNT(S) 14.00', Math.abs(Number(r.discounts_sum)-14)<0.001 && Number(r.total_discount)===14 && !r.discount_mismatch, 'sum='+r.discounts_sum+' td='+r.total_discount);
  const codes=(ps.flatMap(p=>p.discounts||[])).map(d=>d.code);
  ok('乱码前缀不作为折扣码保存', codes.every(c=>!c || /^\d+$/.test(String(c))), codes.join(','));
}

MC.masterCatalog && null;
const cat = MC.masterCatalog;
ok('masterCatalog 接口齐全', cat && ['lookup','enrichItems','upsertFromReceipt','lookupCloud'].every(k=>typeof cat[k]==='function'));
const byCode = cat.lookup({ item_code: '1774179' });
ok('总项目表按货号命中 DWNY LT OCN', byCode && byCode.name === 'DWNY LT OCN' && byCode.catalog_match === 'local', JSON.stringify(byCode));
cat.upsertFromReceipt({ items: [{ item_code: '888001', barcode: '012345678905', item_name: 'BARCODE ITEM' }] });
const byBar = cat.lookup({ barcode: '012345678905' });
ok('总项目表按条形码命中', byBar && byBar.name === 'BARCODE ITEM' && byBar.item_code === '888001', JSON.stringify(byBar));
const enriched = cat.enrichItems([
  { item_code: '1774179', item_name: '??' },
  { item_code: '2392786', item_name: '' },
  { item_code: '669', item_name: '5 DOZ EGGS' }
]);
ok('残缺品名按本地表补全并保留 OCR 名', enriched[0].item_name === 'DWNY LT OCN' && enriched[0].ocr_name === '??' && enriched[0].catalog_match === 'local', JSON.stringify(enriched[0]));
ok('缺失品名按本地表补全', enriched[1].item_name === 'PIZZA SINGLE' && enriched[1].catalog_match === 'local', JSON.stringify(enriched[1]));
ok('完整品名不被改掉', enriched[2].item_name === '5 DOZ EGGS');
const cloud = await cat.lookupCloud({ item_code: '1774179' });
ok('lookupCloud 默认不读云端', cloud === null);

// 测试模式写入测试键，不污染正式键
MC.setTestMode(false);
ctx.localStorage.removeItem('mini_cost_master_catalog');
ctx.localStorage.removeItem('mini_cost_test_master_catalog');
cat.upsertFromReceipt({ items: [{ item_code: '777001', item_name: 'FORMAL LEARN' }] });
MC.setTestMode(true);
cat.upsertFromReceipt({ items: [{ item_code: '777002', item_name: 'TEST LEARN' }] });
const formal = ctx.localStorage.getItem('mini_cost_master_catalog') || '';
const testCat = ctx.localStorage.getItem('mini_cost_test_master_catalog') || '';
ok('正式入库学习写入正式本地表', formal.includes('FORMAL LEARN') && !formal.includes('TEST LEARN'));
ok('测试模式学习只写测试本地键', testCat.includes('TEST LEARN') && !testCat.includes('FORMAL LEARN'));
MC.setTestMode(false);
ok('正式模式仍能按货号查到学习结果', (cat.lookup({ item_code: '777001' }) || {}).name === 'FORMAL LEARN');

vm.runInContext(fs.readFileSync(path.join(root, 'docs/costco-catalog.js'), 'utf8'), ctx);
ok('本地总代码库已加载', Array.isArray(ctx.window.COSTCO_CATALOG) && ctx.window.COSTCO_CATALOG.length >= 150, 'n=' + ((ctx.window.COSTCO_CATALOG||[]).length));
ok('总代码库条数', (ctx.window.COSTCO_CATALOG||[]).length >= 150, String((ctx.window.COSTCO_CATALOG||[]).length));
const catCodes = new Set((ctx.window.COSTCO_CATALOG||[]).map(r => String(r.item_code)));
ok('总代码库含真实小票货号 2392786 和 1774179', catCodes.has('2392786') && catCodes.has('1774179'));
ok('总代码库货号都是数字', (ctx.window.COSTCO_CATALOG||[]).every(r => /^\d{2,8}$/.test(String(r.item_code)) && String(r.name||'').trim()));

const emptyName = MC.masterCatalog.enrichItems([{ item_code: '2392786', item_name: '', price: 18.99 }]);
ok('名称为空时按货号补全标准名称', emptyName[0].item_name === 'PIZZA SINGLE' && emptyName[0].catalog_match === 'local', JSON.stringify(emptyName[0]));
const garbled = MC.masterCatalog.enrichItems([{ item_code: '1774179', item_name: '???', price: 24.99 }]);
ok('名称乱码时按货号补全且保留原文', garbled[0].item_name === 'DWNY LT OCN' && garbled[0].ocr_name === '???', JSON.stringify(garbled[0]));
const unknown = MC.masterCatalog.enrichItems([{ item_code: '000', item_name: '', price: 1 }]);
ok('未知货号且名称为空不报错', unknown.length === 1 && unknown[0].item_name === '');
const salesByCode = MC.classifyItem({ id: 'n1', store_code: '548', purchase_date: '2026-12-04', invoice_number: '1' }, { item_code: '2392786', item_name: '', price: 18.99 }, MC.testSales(), '2026-12-24');
ok('名称为空时调价仍按货号匹配', salesByCode.kind === 'adjustment' && Math.abs(salesByCode.refund - 5) < 0.001, JSON.stringify(salesByCode));
const nameOnly = MC.classifyItem({ id: 'n2', store_code: '548', purchase_date: '2026-12-04', invoice_number: '1' }, { item_code: '', item_name: 'PIZZA SINGLE', price: 18.99 }, MC.testSales(), '2026-12-24');
ok('只有名称没有货号不按名称匹配调价', nameOnly.matched === false && nameOnly.kind === 'none', JSON.stringify(nameOnly));
const html = fs.readFileSync(path.join(root, 'docs/index.html'), 'utf8');
ok('核对页提示重点核对货号', html.includes('请重点核对货号 / 项目号码'));
ok('折扣行可以单独删除', html.includes("d.querySelector('.rowdelbtn').addEventListener('click',()=>{ d.remove(); refreshCountAfterRowEdit(); })"));
ok('修改货号会查本地总表', html.includes('applyCatalogToRow(tr)') && html.includes('showCatalogSuggest(tr)'));

const sug = MC.masterCatalog.suggest('150', 8);
ok('部分货号 150 能从本地库给出候选', Array.isArray(sug) && sug.length > 0 && sug.length <= 8 && sug.every(x => x.item_code && x.name), JSON.stringify(sug.slice(0,3)));
ok('候选优先货号前缀匹配', sug[0] && String(sug[0].item_code).indexOf('150') === 0, sug[0] && sug[0].item_code);
const html2 = fs.readFileSync(path.join(root, 'docs/index.html'), 'utf8');
ok('商品行保持横排三列：代码、金额、名称', html2.includes('item-grid') && html2.includes('line-code') && html2.includes('line-price') && html2.includes('line-name'));
ok('金额列向下错位半行', html2.includes('.line-price{margin-left:0;margin-top:11px'));
ok('对账相符时显示绿色核对通过', html2.includes('✓ 与小票票面总计相符，核对通过') && html2.includes('sb-ok'));

const listed = MC.masterCatalog.list();
ok('商品总库合并后不少于 1278 项', listed.length >= 1278, String(listed.length));
ok('按货号前缀 239278 能搜到披萨', MC.masterCatalog.search('239278').some(r => r.item_code === '2392786'));
ok('按名称 pizza 不区分大小写能搜到', MC.masterCatalog.search('pizza').some(r => /pizza/i.test(r.name)));
ok('按名称 KIRKLAND 能搜到', MC.masterCatalog.search('KIRKLAND').length > 0);
const catHtml = fs.readFileSync(path.join(root, 'docs/catalog.html'), 'utf8');
ok('商品总库页有搜索、清空、复制和加入待购', catHtml.includes('catQuery') && catHtml.includes('catClear') && catHtml.includes('复制货号') && catHtml.includes('加入待购') && catHtml.includes('testWishAdd'));
ok('首页有商品总库入口', fs.readFileSync(path.join(root, 'docs/index.html'), 'utf8').includes('quickCatalog'));
ok('待购页有查商品总库入口', fs.readFileSync(path.join(root, 'docs/wishlist.html'), 'utf8').includes('goCatalog'));

const langley = parseReceipt(`VOID
Langley #259
20499 64th AVE
Langley, BC V2Y 1N5
COSTCO WHOLESALE
SELF-CHECKOUT
P2 Member 111783845229
366500 SOFTSOAP LS 14.99 GP
1920495 KS DIAPER S6 46.99 GP
2392786 PIZZA SINGLE 17.99
0000397767 / 2392786 4.00-
2392786 PIZZA SINGLE 17.99
0000397767 / 2392786 4.00-
SUBTOTAL 89.96
TAX 7.44
**** TOTAL 7.44
AMOUNT: $97.40
MasterCard 97.40
TOTAL TAX 7.44
Items Sold: 4`.split('\n').map(text=>({text,conf:0.9})));
ok('12/24 Langley 黑底 TOTAL 漏认时总计按小计+税得到 97.40', langley.subtotal===89.96 && langley.tax===7.44 && Math.abs(langley.total-97.40)<0.001, JSON.stringify({subtotal:langley.subtotal,tax:langley.tax,total:langley.total}));
const langleyCodes=(langley.items||[]).map(it=>String(it.item_code||''));
ok('抬头门店号、街道号、会员号不当货号', !langleyCodes.includes('259') && !langleyCodes.includes('20499') && !langleyCodes.includes('111783845229'), langleyCodes.join(','));
ok('Langley 商品货号仍保留', langleyCodes.includes('366500') && langleyCodes.includes('1920495') && langleyCodes.includes('2392786'), langleyCodes.join(','));
const html3=fs.readFileSync(path.join(root,'docs/index.html'),'utf8');
ok('金额不符时核对框用红字', html3.includes('sb-bad') && html3.includes('#dc2626'));
ok('核对通过时入库按钮显示绿色通过文案', html3.includes('✓ 核对通过 · 确认入库'));
ok('金额未对齐时入库按钮不亮绿', html3.includes('金额未对齐 · 仍要入库') && html3.includes('save-mismatch'));
ok('修改小计或税时同步总计', html3.includes('syncDetailMath') && html3.includes('calcTotal'));
console.log(rows.join('\n'));
console.log(fail ? 'FAILED ' + fail : 'ALL PASS ' + rows.length);
process.exit(fail ? 1 : 0);
