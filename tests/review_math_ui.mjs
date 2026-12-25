
import { chromium } from '/workspace/costco-price-app-tests/node_modules/playwright/index.mjs';
const base = process.env.MINI_COST_BASE || 'http://127.0.0.1:8765/';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.addInitScript(() => localStorage.setItem('cpa_lang', 'zh'));
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const errors = [];
page.on('pageerror', e => errors.push(e.message));

await page.goto(base + 'index.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);
await page.evaluate(() => {
  const r = {
    store_code: '255', purchase_date: '2026-12-25', subtotal: null, tax: 2.76, total: 99.91,
    total_calculated: false, items: [
      { item_code: '111', item_name: 'ITEM A', price: 40.00, discount: -2, discounts: [{ amount: 2 }], attached_fees: [{ fee_name: 'ENVIRO FEE', amount: 0.15 }] },
      { item_code: '222', item_name: 'ITEM B', price: 59.00, attached_fees: [{ fee_name: 'DEPOSIT', amount: 0.10 }] }
    ],
    product_count: 2, expected_item_count: null, fees: [], unattached_fees: [], auto_removed_count: 0, parts_count: 1
  };
  render(r, 'fee sample');
  document.getElementById('confirmView').style.display = 'block';
});
await page.waitForTimeout(300);
const sub = await page.locator('#subtotal').inputValue();
const calc = await page.locator('#calcTotal').inputValue();
const count = await page.locator('#countInput').inputValue();
const printed = await page.locator('#total').inputValue();
const fees = await page.locator('#items .f-fee-amount').count();
ok(fees >= 2, '核对页有 FEE/DEPOSIT 行: ' + fees);
ok(sub === '97.25', '明细小计含商品、折扣和 FEE/DEPOSIT: ' + sub);
ok(sub !== '', '明细小计不空白');
ok(calc === '100.01', '算出总计 = 明细小计 + 税: ' + calc);
ok(count === '2', '件数只统计商品行: ' + count);
ok(printed === '99.91', '票面总计保留 OCR 值: ' + printed);
const bar1 = await page.locator('#sbCompare').innerText();
const bad = await page.locator('#subtotalBar').evaluate(el => el.classList.contains('sb-bad'));
ok(bad && bar1.includes('$100.01') && bar1.includes('$99.91') && !bar1.includes('$$'), '算出总计与票面总计不符时红字且无双美元符号: ' + bar1);

await page.locator('#total').fill('100.01');
await page.locator('#total').dispatchEvent('input');
await page.waitForTimeout(150);
const good = await page.locator('#subtotalBar').evaluate(el => ({ ok: el.classList.contains('sb-ok'), text: document.getElementById('sbCompare').textContent }));
ok(good.ok && good.text.includes('与小票票面总计相符'), '相符时绿色通过: ' + JSON.stringify(good));

await page.locator('#items .f-fee-amount').first().fill('1.15');
await page.locator('#items .f-fee-amount').first().dispatchEvent('input');
await page.waitForTimeout(150);
const sub2 = await page.locator('#subtotal').inputValue();
const calc2 = await page.locator('#calcTotal').inputValue();
const bar2 = await page.locator('#sbCompare').innerText();
ok(sub2 === '98.25' && calc2 === '101.01', '改费用后明细小计和算出总计实时重算: ' + sub2 + ' / ' + calc2);
ok(bar2.includes('金额未对齐') && !bar2.includes('$$'), '改费用后切回红字: ' + bar2);

await page.evaluate(() => {
  render({ store_code: '255', purchase_date: '2026-12-25', subtotal: null, tax: 6.24, total: 6.24, total_calculated: false,
    items: [{ item_code: '333', item_name: 'ITEM C', price: 90.91 }], product_count: 1, fees: [], unattached_fees: [] }, 'blank');
});
await page.waitForTimeout(200);
const subBlank = await page.locator('#subtotal').inputValue();
const printedBlank = await page.locator('#total').inputValue();
ok(subBlank === '90.91', 'OCR 小计为空时明细小计仍由明细算出: ' + subBlank);
ok(printedBlank === '', '票面总计等于税额时留空，不拿 TAX 冒充: [' + printedBlank + ']');

await page.goto(base + 'catalog.html?test=1', { waitUntil: 'domcontentloaded' });
await page.fill('#catQuery', '31098');
await page.waitForTimeout(300);
const heights = await page.locator('.catrow .acts button').evaluateAll(btns => btns.map(b => Math.round(b.getBoundingClientRect().height)));
ok(heights.length === 2 && heights.every(h => h === 44), '复制货号与加入待购都是 44px: ' + JSON.stringify(heights));

await page.evaluate(() => {
  localStorage.setItem('mini_cost_test_wishlist', JSON.stringify([
    { id: 'pork', item_code: '31098', item_name: 'PORK LOIN', price: '24.34', source: 'catalog', created_at: '2026-12-25T01:10:00' },
    { id: 'live', item_code: '5086', item_name: 'Black Diamond marble Cheestrings', price: '14.99', source: 'catalog', created_at: '2026-12-25T01:10:00' }
  ]));
});
await page.goto(base + 'wishlist.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(700);
await page.locator('.row', { hasText: 'PORK' }).first().click();
await page.waitForTimeout(250);
const pork = await page.locator('#itemBody').innerText();
ok(pork.includes('商品总库') && !pork.includes('catalog'), '来源 catalog 显示为商品总库: ' + pork.replace(/\s+/g, ' '));
ok(pork.includes('近期有折扣记录，以门店现场为准') && !pork.includes('正在打折，值得买'), '无有效期折扣不写正在打折: ' + pork.replace(/\s+/g, ' '));

await page.goto(base + 'wishlist.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(600);
await page.locator('.row', { hasText: 'Cheestrings' }).first().click();
await page.waitForTimeout(250);
const live = await page.locator('#itemBody').innerText();
ok(live.includes('正在打折，值得买'), '有效期未过才显示正在打折: ' + live.replace(/\s+/g, ' '));

ok(errors.length === 0, '无脚本错误: ' + errors.join(' | '));
await browser.close();
console.log(fail ? 'FAILED ' + fail : 'ALL PASS');
process.exit(fail ? 1 : 0);
