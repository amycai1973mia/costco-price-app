
import { chromium } from '/workspace/costco-price-app-tests/node_modules/playwright/index.mjs';
const base = process.env.MINI_COST_BASE || 'http://127.0.0.1:8765/';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.addInitScript(() => { localStorage.setItem('cpa_lang','zh'); });
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const errors = [];
page.on('pageerror', e => errors.push(e.message));

await page.goto(base + 'catalog.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(600);
const box = await page.locator('#catQuery').boundingBox();
const clear = await page.locator('#catClear').boundingBox();
const font = await page.locator('#catQuery').evaluate(el => getComputedStyle(el).fontSize);
const ph = await page.locator('#catQuery').getAttribute('placeholder');
ok(box && box.height >= 42, '搜索栏高度 >= 42px: ' + (box && box.height));
ok(clear && Math.abs(clear.height - box.height) <= 2, '搜索栏与清空等高: ' + (clear && clear.height) + ' / ' + (box && box.height));
ok(font === '16px', '搜索栏字号 16px: ' + font);
ok((ph || '').includes('31098'), '搜索占位提示: ' + ph);

await page.fill('#catQuery', '31098');
await page.waitForTimeout(300);
const pork = await page.locator('.catrow').first().innerText();
ok(pork.includes('正常价') && pork.includes('24.34'), '有价商品展示正常价: ' + pork.replace(/\s+/g,' '));
ok(pork.includes('折后') && pork.includes('18.34') && pork.includes('立减'), '带折扣对比展示: ' + pork.replace(/\s+/g,' '));
const moreHidden = await page.locator('#catMore').evaluate(el => el.hidden && getComputedStyle(el).display === 'none');
const count = await page.locator('#catCount').innerText();
ok(count.includes('找到 1 项') && moreHidden, '仅 1 条结果时隐藏加载更多: ' + count + ' hidden=' + moreHidden);

await page.fill('#catQuery', '');
await page.waitForTimeout(300);
const moreText = await page.locator('#catMore').innerText();
const moreShown = await page.locator('#catMore').evaluate(el => !el.hidden && getComputedStyle(el).display !== 'none');
ok(moreShown && /剩余\s*\d+/.test(moreText), '还有剩余时显示加载更多及剩余条数: ' + moreText);

const none = await page.evaluate(() => {
  const rows = MiniCost.masterCatalog.list();
  const hit = rows.find(r => r.regularPrice == null && r.salePrice == null);
  return hit ? { code: hit.item_code, n: rows.filter(r => r.regularPrice == null && r.salePrice == null).length, priced: rows.filter(r => r.regularPrice != null).length, sale: rows.filter(r => r.salePrice != null || r.discountAmount != null).length, total: rows.length } : null;
});
console.log('stats', JSON.stringify(none));
if (none) {
  await page.fill('#catQuery', none.code);
  await page.waitForTimeout(300);
  const txt = await page.locator('.catrow').first().innerText();
  ok(txt.includes('暂无参考价') && !/\$\d/.test(txt), '无价商品不编造价格: ' + txt.replace(/\s+/g,' '));
} else ok(false, '没有无价商品样本');

await page.evaluate(() => { localStorage.removeItem('mini_cost_test_wishlist'); });
await page.goto(base + 'catalog.html?test=1', { waitUntil: 'domcontentloaded' });
await page.fill('#catQuery', '1793017');
await page.waitForTimeout(300);
const kim = await page.locator('.catrow').first().innerText();
ok(kim.includes('10.99'), 'KIMCHI 总库显示真实正常价: ' + kim.replace(/\s+/g,' '));
await page.locator('.cat-wish').first().click();
await page.waitForTimeout(300);
const stored = await page.evaluate(() => MiniCost.testWishAll());
ok(stored.some(r => String(r.item_code)==='1793017' && String(r.price).includes('10.99')), '加入待购写入真实价格: ' + JSON.stringify(stored));

await page.goto(base + 'wishlist.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);
const wishText = await page.locator('body').innerText();
ok(wishText.includes('KIMCHI') && wishText.includes('10.99') && !/KIMCHI[\s\S]{0,40}—/.test(wishText), '待购列表显示 KIMCHI 价格');
await page.locator('.row', { hasText: 'KIMCHI' }).first().click();
await page.waitForTimeout(300);
const detail = await page.locator('#itemBody').innerText();
ok(detail.includes('10.99') && !detail.includes('—'), '待购详情不再显示 —: ' + detail.replace(/\s+/g,' '));

await page.evaluate(() => {
  const all = MiniCost.testWishAll().filter(r => String(r.item_code) !== '1793017');
  all.push({ id:'old-kimchi', item_code:'1793017', item_name:'KIMCHI 1.5KG', price:'', source:'catalog', created_at:'2026-12-25T01:11:00' });
  localStorage.setItem('mini_cost_test_wishlist', JSON.stringify(all));
});
await page.goto(base + 'wishlist.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(600);
await page.locator('.row', { hasText: 'KIMCHI' }).first().click();
await page.waitForTimeout(300);
const oldDetail = await page.locator('#itemBody').innerText();
ok(oldDetail.includes('10.99') && !oldDetail.includes('当前价格\n—') && !oldDetail.endsWith('—'), '旧的空价格待购项打开后补齐展示: ' + oldDetail.replace(/\s+/g,' '));

await page.evaluate(() => {
  localStorage.setItem('mini_cost_test_wishlist', JSON.stringify([{ id:'pork', item_code:'31098', item_name:'PORK LOIN', price:'', source:'catalog', created_at:'2026-12-25T01:10:00' }]));
});
await page.goto(base + 'wishlist.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(600);
await page.locator('.row', { hasText: 'PORK' }).first().click();
await page.waitForTimeout(300);
const porkDetail = await page.locator('#itemBody').innerText();
ok(porkDetail.includes('24.34') && porkDetail.includes('18.34') && porkDetail.includes('立减') && (porkDetail.includes('正在打折') || porkDetail.includes('近期有折扣记录，以门店现场为准')), '待购详情展示折扣对比: ' + porkDetail.replace(/\s+/g,' '));

ok(errors.length === 0, '页面无脚本错误: ' + errors.join(' | '));
await browser.close();
console.log(fail ? 'FAILED ' + fail : 'ALL PASS');
process.exit(fail ? 1 : 0);
