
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

ok(await page.locator('#addItemBtn').count() === 1 && !(await page.locator('#addItemBtn').isVisible()), '有商品时不显示底部「加一行商品」');
ok(await page.locator('#addFeeBtn').count() === 0, '底部「加一行费用」已去掉');
ok(await page.locator('tr.inlinebar').count() === 1, '同一时间只显示一组快捷条');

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

// 点折扣行 / 费用行：快捷条出现在它所属商品的下面
await page.locator('#items tr.discrow .f-discount').first().click();
await page.waitForTimeout(100);
const ownerSel = await page.evaluate(() => { const sel = document.querySelector('#items tr.itemrow.row-selected .f-code'); return sel ? sel.value : null; });
ok(ownerSel === '695035', '点折扣行选中所属商品 695035: ' + ownerSel);
await page.locator('#items tr.feerow .f-fee-amount').first().click();
await page.waitForTimeout(100);
const feeSeq = await page.evaluate(() => [...document.querySelectorAll('#items tr')].map(tr => tr.classList.contains('itemrow') ? 'item:' + tr.querySelector('.f-code').value : (tr.classList.contains('feerow') ? 'fee' : (tr.classList.contains('discrow') ? 'disc' : 'bar'))));
const fm = feeSeq.indexOf('item:695035');
const barIdx = feeSeq.indexOf('bar');
ok(await page.locator('tr.inlinebar').count() === 1 && barIdx > fm && barIdx < feeSeq.indexOf('item:333333'), '点费用行后快捷条在所属商品 695035 一组的下面: ' + feeSeq.join(' | '));
const dIdx = feeSeq.indexOf('disc');
ok(dIdx > fm && feeSeq.indexOf('fee') > dIdx, '折扣行排在费用行前面（与小票顺序一致）: ' + feeSeq.join(' | '));

// 换到另一行，快捷条跟过去
await page.locator('#items tr.itemrow .f-code').nth(0).click();
await page.waitForTimeout(100);
const movedSel = await page.locator('#items tr.itemrow.row-selected .f-code').inputValue();
ok(movedSel === '111111' && await page.locator('tr.inlinebar').count() === 1, '换到第一行后只剩一组快捷条并跟随: ' + movedSel);

// 手机上：输入框失焦后点快捷条按钮仍有效
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await page.locator('tr.inlinebar .ins-fee').tap().catch(async () => { await page.locator('tr.inlinebar .ins-fee').click(); });
await page.waitForTimeout(100);
ok(await page.locator('#items tr.feerow').count() >= 3, '失焦后点「+ 环保费/押金」仍能加一行: ' + await page.locator('#items tr.feerow').count());

await page.locator('h2', { hasText: '商品' }).click();
await page.waitForTimeout(100);
ok(await page.locator('tr.inlinebar').count() === 0, '点空白处取消选中');
ok(!(await page.locator('#addItemBtn').isVisible()), '有商品时底部仍不显示「加一行商品」');

// 删光所有商品后，才显示一个「+ 加一行商品」
await page.evaluate(() => { document.querySelectorAll('#items tr.itemrow .rowdelbtn').forEach(b => b.click()); });
await page.waitForTimeout(100);
ok(await page.locator('#items tr.itemrow').count() === 0 && await page.locator('#addItemBtn').isVisible(), '没有商品时显示「+ 加一行商品」');
await page.locator('#addItemBtn').click();
await page.waitForTimeout(100);
ok(await page.locator('#items tr.itemrow').count() === 1 && !(await page.locator('#addItemBtn').isVisible()), '点「+ 加一行商品」后新增一行并隐藏该按钮');
ok(await page.locator('#undoDel').count() === 1, '保留「恢复刚删的一行」');

ok(errors.length === 0, '零 JS 报错: ' + errors.join(' | '));
await browser.close();
console.log(fail ? 'FAILED ' + fail : 'ALL PASS');
process.exit(fail ? 1 : 0);
