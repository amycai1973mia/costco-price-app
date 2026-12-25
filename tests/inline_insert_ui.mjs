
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
await page.waitForTimeout(700);
await page.evaluate(() => {
  render({
    store_code: '255', purchase_date: '2026-12-25', tax: 1.00, total: 40.00,
    items: [
      { item_code: '111111', item_name: 'FIRST', price: 10 },
      { item_code: '695035', item_name: 'MIDDLE', price: 20 },
      { item_code: '333333', item_name: 'LAST', price: 10 }
    ],
    product_count: 3, fees: [], unattached_fees: []
  }, 'inline');
  document.getElementById('confirmView').style.display = 'block';
});
await page.waitForTimeout(200);
ok(await page.locator('tr.inlinebar').count() === 0, '未选中时不显示快捷条');
const label = await page.locator('#total').evaluate(el => el.closest('tr').querySelector('th').innerText);
ok(label.trim() === '票面总计 $', '标签改为票面总计 $: ' + label);
const bg = await page.locator('#subtotal').evaluate(el => getComputedStyle(el).backgroundColor);
const bg2 = await page.locator('#calcTotal').evaluate(el => getComputedStyle(el).backgroundColor);
ok(bg === 'rgb(243, 244, 246)' && bg2 === 'rgb(243, 244, 246)', '自动计算栏浅灰底: ' + bg + ' / ' + bg2);

await page.locator('#items tr.itemrow').nth(1).click();
await page.waitForTimeout(150);
const selected = await page.locator('#items tr.itemrow.row-selected .f-code').inputValue();
const barText = await page.locator('tr.inlinebar').innerText();
ok(selected === '695035', '点选中间行 695035: ' + selected);
ok(barText.includes('+ 折扣') && barText.includes('+ 环保费/押金') && barText.includes('+ 下方插商品'), '选中后弹出快捷条: ' + barText.replace(/\s+/g,' '));
const order1 = await page.evaluate(() => [...document.querySelectorAll('#items tr')].map(tr => tr.className + ':' + ((tr.querySelector('.f-code')||{}).value || '')));
const idxSel = order1.findIndex(x => x.includes('695035'));
ok(order1[idxSel+1] && order1[idxSel+1].startsWith('inlinebar'), '快捷条紧贴选中行下方: ' + order1.join(' | '));

const itemBtn = await page.locator('#addItemBtn').innerText();
const feeBtn = await page.locator('#addFeeBtn').innerText();
ok(itemBtn.includes('在 695035 下方加一行商品'), '底部商品按钮联动: ' + itemBtn);
ok(feeBtn.includes('给 695035 加一行费用'), '底部费用按钮联动: ' + feeBtn);

await page.locator('tr.inlinebar .ins-fee').click();
await page.locator('#items .f-fee-amount').last().fill('0.15');
await page.locator('tr.inlinebar .ins-fee').click();
await page.locator('#items .f-fee-amount').last().fill('0.10');
await page.waitForTimeout(150);
const seq = await page.evaluate(() => [...document.querySelectorAll('#items tr')].map(tr => {
  if (tr.classList.contains('itemrow')) return 'item:' + tr.querySelector('.f-code').value;
  if (tr.classList.contains('feerow')) return 'fee:' + tr.querySelector('.f-fee-amount').value;
  if (tr.classList.contains('discrow')) return 'disc:' + tr.querySelector('.f-discount').value;
  if (tr.classList.contains('inlinebar')) return 'bar';
  return tr.className;
}));
const mid = seq.indexOf('item:695035');
ok(seq[mid+1] === 'fee:0.15' && seq[mid+2] === 'fee:0.10' && seq[mid+3] === 'bar' && seq[mid+4] === 'item:333333', '连插两行费用在 695035 正下方而不是末尾: ' + seq.join(' | '));
const sub = await page.locator('#subtotal').inputValue();
ok(sub === '40.25', '费用计入明细小计: ' + sub);

await page.locator('tr.inlinebar .ins-disc').click();
await page.locator('#items .f-discount').last().fill('-1.00');
await page.locator('#items .f-discount').last().dispatchEvent('input');
await page.waitForTimeout(100);
const seq2 = await page.evaluate(() => [...document.querySelectorAll('#items tr')].map(tr => {
  if (tr.classList.contains('itemrow')) return 'item:' + tr.querySelector('.f-code').value;
  if (tr.classList.contains('feerow')) return 'fee';
  if (tr.classList.contains('discrow')) return 'disc';
  if (tr.classList.contains('inlinebar')) return 'bar';
  return tr.className;
}));
const mid2 = seq2.indexOf('item:695035');
ok(seq2.slice(mid2+1, mid2+4).includes('disc') && seq2.indexOf('item:333333') > seq2.indexOf('disc'), '折扣插在 695035 下方: ' + seq2.join(' | '));
const sub2 = await page.locator('#subtotal').inputValue();
ok(sub2 === '39.25', '折扣计入明细小计: ' + sub2);

await page.locator('tr.inlinebar .ins-item').click();
await page.waitForTimeout(100);
const codes = await page.locator('#items tr.itemrow .f-code').evaluateAll(els => els.map(e => e.value));
ok(codes.join(',') === '111111,695035,,333333', '下方插商品在 695035 之后、末尾之前: ' + codes.join(','));
const focused = await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('f-code'));
ok(focused, '新商品行聚焦货号框');
const newSelected = await page.locator('#items tr.itemrow.row-selected .f-code').inputValue();
ok(newSelected === '', '新插入商品成为选中行');

await page.locator('#items tr.itemrow .f-code').nth(1).click();
await page.locator('#addFeeBtn').click();
await page.waitForTimeout(100);
const codesAfterBottom = await page.evaluate(() => [...document.querySelectorAll('#items tr')].map(tr => tr.classList.contains('itemrow') ? 'item:' + tr.querySelector('.f-code').value : (tr.classList.contains('feerow') ? 'fee' : (tr.classList.contains('discrow') ? 'disc' : 'bar'))));
const m = codesAfterBottom.indexOf('item:695035');
ok(codesAfterBottom[m+1] !== 'item:333333' && codesAfterBottom.lastIndexOf('fee') < codesAfterBottom.indexOf('item:333333'), '底部费用按钮也插在 695035 下方: ' + codesAfterBottom.join(' | '));

await page.locator('h2', { hasText: '商品' }).click();
await page.waitForTimeout(100);
ok(await page.locator('tr.inlinebar').count() === 0, '点空白处取消选中');
ok((await page.locator('#addItemBtn').innerText()).includes('加一行商品') && !(await page.locator('#addItemBtn').innerText()).includes('695035'), '取消选中后底部按钮恢复原文案');

ok(errors.length === 0, '零 JS 报错: ' + errors.join(' | '));
await browser.close();
console.log(fail ? 'FAILED ' + fail : 'ALL PASS');
process.exit(fail ? 1 : 0);
