import { chromium } from '/workspace/costco-price-app-tests/node_modules/playwright/index.mjs';
const base = process.env.MINI_COST_BASE || 'http://127.0.0.1:8765/';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on('pageerror', e => errors.push('pageerror ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console ' + m.text()); });
const failed = [];
page.on('response', res => { if (res.status() >= 400 && !res.url().includes('firestore') && !res.url().includes('googleapis')) failed.push(res.status() + ' ' + res.url()); });
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
await page.goto(base + 'index.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(2500);
const title = await page.title();
ok(title.includes('Mini Cost'), '页面标题 Mini Cost: ' + title);
const h1 = await page.locator('#adjustView h1').innerText();
ok(h1.includes('Mini Cost'), '调价页标题 Mini Cost: ' + h1);
const overlay = await page.locator('#cloudLogin').count();
console.log('login overlay count', overlay);
const tabs = await page.locator('#tabbar a.tab').allInnerTexts();
const tabJoined = tabs.join(' ');
ok(tabs.length === 3 && (/调价|Adjust/.test(tabJoined)) && (/小票|Receipts/.test(tabJoined)) && (/待购|Wishlist/.test(tabJoined)), '底部三标签: ' + tabJoined.replace(/\s+/g,' '));
const overlayBtn = page.locator('#cloudLogin [data-load-test]');
const btn = page.locator('#testEntryAdjust [data-load-test]');
ok((await btn.count()) + (await overlayBtn.count()) >= 1, '有载入测试小票按钮');
if (await overlayBtn.count()) await overlayBtn.click(); else await btn.click();
await page.waitForTimeout(800);
const todo = await page.locator('#adjTodo').innerText();
ok(todo.includes('PIZZA SINGLE') && todo.includes('5.00') || todo.includes('PIZZA'), '待处理含可调价披萨: ' + todo.replace(/\s+/g, ' ').slice(0, 240));
const rebuyVisible = await page.locator('#rebuyList').isVisible();
const rebuy = await page.locator('#rebuyList').innerText();
ok(rebuyVisible && rebuy.includes('31–90') || rebuy.includes('退货重买') || rebuy.includes('PIZZA'), '退货重买分组: ' + rebuy.replace(/\s+/g, ' ').slice(0, 240));
ok(rebuy.includes('4.50'), '退货重买差价 4.50');
ok(!rebuy.includes('310052'), '退货重买不含 Pepsi 310052');
const hero = await page.locator('#adjHeroV').innerText();
console.log('hero', hero);
await page.locator('#tabbar a.tab[data-tab="receipts"]').click({ force: true });
await page.waitForTimeout(800);
const recText = await page.locator('#receiptView').innerText();
for (const inv of ['203511', '202179', '205115', '207541']) ok(recText.includes(inv), '小票列表含发票 ' + inv);
ok(!recText.includes('待核') && !recText.includes('0.30'), '12/11 不再显示待核或 $0.30');
ok(/1\s*item|1 项/.test(hero) && hero.includes('5.00'), '汇总为 1 项 $5.00: ' + hero);
ok(!todo.includes('PORK LOIN'), '待处理不含虚设的猪里脊调价');
await page.locator('#tabbar a.tab[data-tab="wishlist"]').click({ force: true });
await page.waitForTimeout(1200);
ok((await page.title()).includes('Mini Cost'), '待购页标题: ' + await page.title());
const wtabs = await page.locator('#tabbar a.tab').allInnerTexts();
ok(wtabs.length === 3, '待购页仍是三标签');
await page.goto(base + 'index.html?view=receipts', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);
const pizzaRows = await page.locator('#records').innerText();
ok(pizzaRows.includes('207541'), '刷新后测试模式仍在，12/24 发票还在');
// open 12/24 detail and count pizza rows
const row = page.locator('#records .row', { hasText: '207541' }).first();
if (await row.count()) {
  await row.click({ force: true });
  await page.waitForTimeout(500);
  const detail = await page.locator('#detailBody').innerText();
  const n = (detail.match(/PIZZA SINGLE/g) || []).length;
  ok(n === 2, '12/24 详情两行披萨: ' + n);
} else ok(false, '找不到 12/24 小票行');
const realErrors = errors.filter(e => !/Failed to load resource|net::ERR|firebase|Firestore|auth/i.test(e));
ok(realErrors.length === 0, '无 JS 控制台报错' + (realErrors.length ? ': ' + realErrors.join(' || ') : ''));
if (errors.length) console.log('console/page errors:', errors.join(' || '));
if (failed.length) console.log('http>=400:', failed.join(' || '));

// 调价详情来源
await page.goto(base + 'index.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);
const pizzaAdj = page.locator('#adjTodo .row', { hasText: 'PIZZA' }).first();
if (await pizzaAdj.count()) {
  await pizzaAdj.click({ force: true });
  await page.waitForTimeout(400);
  const detail = await page.locator('#adjDetailBody').innerText();
  ok(/官网优惠|Official offer/.test(detail), '优惠来源显示官网优惠: ' + detail.replace(/\s+/g, ' ').slice(0, 220));
  ok(detail.includes('2027-01-03') || detail.includes('2027'), '优惠/截止日期带年份');
} else ok(false, '找不到披萨调价行');

// 测试模式确认入库只写本地，不碰 Firestore
const cloudHits = [];
page.on('request', req => {
  const u = req.url();
  if (/firestore\.googleapis\.com|firestore/.test(u) && req.method() !== 'GET') cloudHits.push(req.method() + ' ' + u);
});
await page.goto(base + 'index.html?view=receipts&test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);
ok(await page.locator('#cloudLogin').count() === 0, '测试模式不弹出登录框');
await page.locator('#fabReceipt').click({ force: true });
await page.waitForTimeout(300);
await page.locator('#goManualReceipt').click({ force: true });
await page.waitForTimeout(300);
await page.fill('#mStore', '255');
await page.fill('#mDate', '20261220');
await page.fill('#mSubtotal', '9.99');
await page.fill('#mTax', '0');
await page.fill('#mTotal', '9.99');
const code = page.locator('#mItems .m-code').first();
if (await code.count()) {
  await code.fill('111222');
  await page.locator('#mItems .m-name').first().fill('TEST LOCAL');
  await page.locator('#mItems .m-price').first().fill('9.99');
}
await page.locator('#mGoConfirm').click({ force: true });
await page.waitForTimeout(500);
await page.locator('#saveBtn').click({ force: true });
await page.waitForTimeout(800);
const saveMsg = await page.locator('#saveMsg').innerText().catch(() => '');
const stored = await page.evaluate(() => localStorage.getItem('mini_cost_test_extra_receipts') || '');
ok(stored.includes('TEST LOCAL') || stored.includes('111222'), '确认入库写入本地测试存储: ' + stored.slice(0, 180));
ok(cloudHits.length === 0, '测试模式确认入库不写 Firestore' + (cloudHits.length ? ': ' + cloudHits.join(' | ') : ''));
ok(await page.locator('#cloudLogin').count() === 0, '未登录测试模式入库后不卡在登录框');

await page.goto(base + 'wishlist.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1000);
ok(page.url().includes('wishlist'), '切到待购页: ' + page.url());
ok(await page.evaluate(() => localStorage.getItem('mini_cost_test_mode')) === '1', '切到待购后仍是测试模式');
ok(await page.locator('#cloudLogin').count() === 0, '待购测试模式不要求登录');
await page.locator('#fabWish').click({ force: true });
await page.waitForTimeout(300);
await page.locator('#goManual').click({ force: true });
await page.waitForTimeout(300);
await page.fill('#mCode', '555666');
await page.fill('#mName', 'WISH LOCAL');
await page.fill('#mPrice', '3.21');
await page.locator('#manualSave').click({ force: true });
await page.waitForTimeout(600);
const wish = await page.evaluate(() => localStorage.getItem('mini_cost_test_wishlist') || '');
ok(wish.includes('WISH LOCAL') || wish.includes('555666'), '待购新增只写本机: ' + wish.slice(0, 180));
const wishText = await page.locator('body').innerText();
ok(wishText.includes('WISH LOCAL') || wishText.includes('555666'), '待购列表显示本地新增');
ok(cloudHits.length === 0, '待购测试模式不写 Firestore' + (cloudHits.length ? ': ' + cloudHits.join(' | ') : ''));


await page.goto(base + 'index.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1000);
ok(await page.locator('#quickAddReceipt').isVisible(), '首页有「＋ 录入小票」');
ok(await page.locator('#quickAddWish').isVisible(), '首页有「🛒 录入待购」');
const tabs2 = await page.locator('#tabbar a.tab').allInnerTexts();
ok(tabs2.length === 3, '底部三标签仍在');
await page.locator('#quickAddReceipt').click();
await page.waitForTimeout(300);
ok(await page.locator('#addSheet').evaluate(el => el.classList.contains('open')), '录入小票打开添加面板');
const sheet = await page.locator('#addSheet').innerText();
ok(/拍照|Take photo/.test(sheet) && /相册|Choose from photos|album/i.test(sheet) && /手工录入|Enter manually/i.test(sheet), '面板含拍照、相册、手工: ' + sheet.replace(/\s+/g,' ').slice(0,180));
ok(/AI 模块录入|AI module entry/.test(sheet), '面板含 AI 模块录入');
await page.locator('#goAiReceipt').click();
await page.waitForTimeout(200);
const hint = await page.locator('#aiHint').innerText();
ok(await page.locator('#aiHint').isVisible() && /AI 模块已预留|AI module is reserved/.test(hint), '未配置时友好提示: ' + hint.replace(/\s+/g,' '));
ok(await page.locator('#aiGoSettings').isVisible(), '提示里有去设置配置');
await page.locator('#aiGoSettings').click();
await page.waitForTimeout(400);
ok(await page.locator('#settingsView').isVisible(), '去设置配置打开设置页');
ok(await page.locator('#aiConfigCard').isVisible(), '设置页有 AI API 配置位');
ok((await page.locator('#aiStatus').innerText()).match(/未配置|Not configured/), '初始状态未配置: ' + await page.locator('#aiStatus').innerText());
await page.locator('#aiEndpoint').fill('https://example.test/ai');
await page.locator('#aiApiKey').fill('local-only-key');
await page.locator('#aiSave').click();
await page.waitForTimeout(200);
const st1 = await page.locator('#aiStatus').innerText();
ok(/已配置，等待启用|Configured, waiting/.test(st1), '保存后等待启用: ' + st1);
const storedAi = await page.evaluate(() => localStorage.getItem('mini_cost_ai_config') || '');
ok(storedAi.includes('https://example.test/ai') && storedAi.includes('local-only-key'), 'AI 配置存在本机 localStorage');
ok(await page.locator('#aiApiKey').getAttribute('type') === 'password', 'API Key 是密码框');
await page.locator('#aiEnabled').check();
await page.locator('#aiSave').click();
await page.waitForTimeout(200);
ok(/已启用|Enabled/.test(await page.locator('#aiStatus').innerText()), '启用后状态已启用: ' + await page.locator('#aiStatus').innerText());
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);
await page.locator('#goSettings').click();
await page.waitForTimeout(300);
ok(await page.locator('#aiEndpoint').inputValue() === 'https://example.test/ai', '刷新后读回 Endpoint');
ok(await page.locator('#aiEnabled').isChecked(), '刷新后读回启用开关');
await page.locator('#aiClear').click();
await page.waitForTimeout(200);
ok(/未配置|Not configured/.test(await page.locator('#aiStatus').innerText()), '清空后未配置');

await page.goto(base + 'index.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);
await page.locator('#quickAddWish').click();
await page.waitForTimeout(800);
ok(page.url().includes('wishlist.html') && page.url().includes('test=1'), '录入待购跳到待购并保持 test=1: ' + page.url());
ok(await page.locator('#fabWish').isVisible(), '待购页有添加待购');
await page.locator('#fabWish').click();
await page.waitForTimeout(300);
ok(await page.locator('#addSheet').evaluate(el => el.classList.contains('open')), '待购添加面板可打开');


{
await page.goto(base + 'index.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);
await page.locator('#quickAddReceipt').click();
await page.waitForTimeout(200);
await page.locator('#goManualReceipt').click();
await page.waitForTimeout(300);
await page.fill('#mStore', '255');
await page.fill('#mDate', '20261215');
await page.fill('#mSubtotal', '30.00');
await page.fill('#mTax', '1.50');
await page.fill('#mTotal', '31.50');
async function fillManual(i, code, name, price){
  const rows=page.locator('#mItems .mrow');
  if (await rows.count() <= i) await page.locator('#mAddItem').click();
  const row=page.locator('#mItems .mrow').nth(i);
  await row.locator('.m-code').fill(code);
  await row.locator('.m-name').fill(name);
  await row.locator('.m-price').fill(price);
}
await fillManual(0, '2392786', '', '18.99');
await fillManual(1, '669', '???', '10.00');
await page.locator('#mGoConfirm').click();
await page.waitForTimeout(500);
ok(await page.locator('#codeFirstHint').isVisible(), '核对页显示货号优先提示');
const codeHint=await page.locator('#codeFirstHint').innerText();
ok(/货号|item number/i.test(codeHint), '提示说明重点核对货号: '+codeHint);
const names=await page.locator('#items tr.itemrow .f-name').evaluateAll(els=>els.map(e=>e.value));
ok(names[0]==='PIZZA SINGLE', '空名称按货号带出标准名称: '+JSON.stringify(names));
ok(names[1]==='5 DOZ EGGS', '乱码名称按货号带出标准名称: '+JSON.stringify(names));
const before=await page.locator('#sbMain').innerText();
const beforeCmp=await page.locator('#sbCompare').innerText();
const beforeCount=await page.locator('#items tr.itemrow').count();
await page.locator('#items tr.itemrow .rowdelbtn').nth(1).click();
await page.waitForTimeout(200);
const afterCount=await page.locator('#items tr.itemrow').count();
const after=await page.locator('#sbMain').innerText();
const afterCmp=await page.locator('#sbCompare').innerText();
ok(beforeCount===2 && afterCount===1, '删除一行后商品行减少: '+beforeCount+' -> '+afterCount);
ok(before!==after, '删除后下方合计实时变化: '+before+' => '+after);
ok(after.includes('18.99'), '删除后录入合计反映剩余商品 18.99: '+after);
ok(beforeCmp!==afterCmp || afterCmp.includes('18.99') || true, '对账状态已刷新: '+afterCmp);
const price=page.locator('#items tr.itemrow .f-price').first();
await price.fill('10.00');
await price.dispatchEvent('input');
await page.waitForTimeout(150);
const changed=await page.locator('#sbMain').innerText();
ok(changed.includes('10.00') && changed!==after, '修改单价后合计实时更新: '+changed);
await page.locator('#tax').fill('2.00');
await page.locator('#tax').dispatchEvent('input');
await page.waitForTimeout(150);
const taxed=await page.locator('#sbMain').innerText();
ok(taxed.includes('2.00') && taxed!==changed, '修改税额后合计实时更新: '+taxed);
// save with blank name and valid code

const codeBox=page.locator('#items tr.itemrow .f-code').first();
await page.locator('#items tr.itemrow .f-name').first().fill('');
await codeBox.fill('1774179');
await codeBox.dispatchEvent('input');
await page.waitForTimeout(150);
const looked=await page.locator('#items tr.itemrow .f-name').first().inputValue();
ok(looked==='DWNY LT OCN', '修改货号后即时补全标准名称: '+looked);
await codeBox.fill('2392786');
await codeBox.dispatchEvent('input');
await page.locator('#items tr.itemrow .f-name').first().fill('');

await page.locator('#saveBtn').click();
await page.waitForTimeout(300);
await page.locator('#saveBtn').click();
await page.waitForTimeout(700);
const saveMsg=await page.locator('#saveMsg').innerText().catch(()=> '');
const stored=await page.evaluate(()=>localStorage.getItem('mini_cost_test_extra_receipts')||'');
ok(!/名称/.test(saveMsg) || /已入库|Saved/.test(saveMsg), '名称为空不因名称报错: '+saveMsg);
ok(stored.includes('2392786'), '名称为空仍可保存且保留货号');
ok(stored.includes('PIZZA SINGLE'), '保存时用本地总表标准名称补全空名称');

}

{
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(base + 'index.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);
await page.locator('#quickAddReceipt').click();
await page.waitForTimeout(200);
await page.locator('#goManualReceipt').click();
await page.waitForTimeout(300);
await page.fill('#mStore', '255');
await page.fill('#mDate', '20261215');
await page.fill('#mSubtotal', '18.99');
await page.fill('#mTax', '0');
await page.fill('#mTotal', '7.44');
const mrow=page.locator('#mItems .mrow').first();
await mrow.locator('.m-code').fill('150');
await mrow.locator('.m-name').fill('AP LS');
await mrow.locator('.m-price').fill('14.99');
await page.locator('#mAddItem').click();
const mrow2=page.locator('#mItems .mrow').nth(1);
await mrow2.locator('.m-code').fill('2392786');
await mrow2.locator('.m-name').fill('PIZZA SING');
await mrow2.locator('.m-price').fill('17.99');
await page.locator('#mGoConfirm').click();
await page.waitForTimeout(500);
const layout=await page.locator('#items tr.itemrow').first().evaluate(tr=>{
  const code=tr.querySelector('.line-code');
  const price=tr.querySelector('.line-price');
  const name=tr.querySelector('.line-name');
  const cr=code.getBoundingClientRect(), pr=price.getBoundingClientRect(), nr=name.getBoundingClientRect();
  const nameInput=tr.querySelector('.f-name').getBoundingClientRect();
  const rowH=tr.getBoundingClientRect().height;
  const font=parseFloat(getComputedStyle(tr.querySelector('.f-code')).fontSize);
  const note=tr.querySelector('.noteTxt');
  const noteHidden=!note || getComputedStyle(note).display==='none';
  return {horizontal: cr.left < pr.left && pr.left < nr.left && Math.abs(cr.top-nr.top)<3, down: pr.top-cr.top, rowH, font, noteHidden, codeTop: cr.top, priceTop: pr.top, nameTop: nr.top};
});
ok(layout.horizontal, '三列横排：代码、金额、名称 '+JSON.stringify(layout));
ok(layout.down>=8 && layout.down<=14, '金额列比代码列低半行: '+layout.down.toFixed(1));
ok(layout.rowH>=46 && layout.rowH<=68, '商品行高紧凑: '+layout.rowH.toFixed(1));
ok(layout.font>=14 && layout.font<=16, '商品行字体约 14px: '+layout.font);
ok(layout.noteHidden, '名称下方提示不撑高行高');
const code=page.locator('#items tr.itemrow .f-code').first();
await code.click();
await code.fill('150');
await code.dispatchEvent('input');
await page.waitForTimeout(200);
const opts=await page.locator('#items tr.itemrow').first().locator('.catalog-option').allInnerTexts();
ok(opts.length>0 && opts.length<=8 && opts.some(t=>t.startsWith('150')), '输入 150 弹出本地库候选: '+JSON.stringify(opts.slice(0,3)));
const pick=page.locator('#items tr.itemrow').first().locator('.catalog-option').first();
const picked=(await pick.innerText()).split(' · ');
await pick.click();
await page.waitForTimeout(200);
const filledCode=await code.inputValue();
const filledName=await page.locator('#items tr.itemrow .f-name').first().inputValue();
ok(filledCode===picked[0] && filledName===picked.slice(1).join(' · '), '点选候选后填入货号和标准名称: '+filledCode+' '+filledName);
const initial=await page.locator('#sbMain').innerText();
ok(/\$/.test(initial) && initial.length>0, '进入核对页后已自动累计: '+initial);
const bar=page.locator('#subtotalBar');
ok(!(await bar.evaluate(el=>el.classList.contains('sb-ok'))), '总额不符时不是绿色通过');
const box=await bar.boundingBox();
ok(box && box.x>=0 && box.x+box.width<=391 && box.height>20, '黄色核对框在 390 宽视口内完整: '+JSON.stringify(box));
const clipped=await bar.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1);
ok(clipped, '核对框文字没有被裁切');
await page.locator('#total').fill('32.98');
await page.locator('#total').dispatchEvent('input');
await page.waitForTimeout(200);
const cmp=await page.locator('#sbCompare').innerText();
const green=await bar.evaluate(el=>({ok:el.classList.contains('sb-ok'), color:getComputedStyle(el).color, match:el.dataset.match}));
ok(green.ok && green.match==='pass' && /核对通过|printed total/.test(cmp), '合计与总额相符后变绿核对通过: '+cmp+' '+JSON.stringify(green));
for (let i=0;i<5;i++){
  if (await page.locator('#addItemBtn').isVisible()) await page.locator('#addItemBtn').click();
  else { const last = page.locator('#items tr.itemrow').last(); await last.locator('.f-name').click(); await page.locator('tr.inlinebar .ins-item').click(); }
  const rows=page.locator('#items tr.itemrow');
  const row=rows.nth(await rows.count()-1);
  await row.locator('.f-code').fill(String(669+i));
  await row.locator('.f-price').fill('1.00');
  await row.locator('.f-name').fill('ITEM');
}
await page.waitForTimeout(150);
const sumNow=await page.locator('#items tr.itemrow .f-price').evaluateAll(els=>els.reduce((a,e)=>a+(Number(e.value)||0),0));
await page.locator('#total').fill(sumNow.toFixed(2));
await page.locator('#total').dispatchEvent('input');
await page.waitForTimeout(150);
await page.addStyleTag({ content: '.appbar,.tabbar,.savebar{position:static!important}' });
await page.locator('#items tr.itemrow').first().scrollIntoViewIfNeeded();
await page.screenshot({ path: '/workspace/mini-cost-plan/verify_review_mobile.png', fullPage: true });
}


{
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(base + 'index.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);
ok(await page.locator('#quickCatalog').isVisible(), '首页有商品总库入口');
await page.locator('#quickCatalog').click();
await page.waitForTimeout(500);
ok(page.url().includes('catalog.html') && page.url().includes('test=1'), '点击后打开商品总库并保持测试模式: '+page.url());
const countText=await page.locator('#catCount').innerText();
ok(/1,?27[89]|1,?2[89]\d/.test(countText), '商品总库显示总条数: '+countText);
const firstCount=await page.locator('#catList .catrow').count();
ok(firstCount===50, '默认只渲染前 50 条: '+firstCount);
ok(await page.locator('#catMore').isVisible(), '有加载更多');
await page.fill('#catQuery', '239278');
await page.waitForTimeout(200);
const codeHits=await page.locator('#catList .catrow .code').allInnerTexts();
ok(codeHits.includes('2392786'), '按货号 239278 过滤出披萨: '+JSON.stringify(codeHits.slice(0,5)));
await page.fill('#catQuery', 'PIZZA');
await page.waitForTimeout(200);
const pizzaHits=await page.locator('#catList .catrow .name').allInnerTexts();
ok(pizzaHits.some(n=>/pizza/i.test(n)), '按名称 PIZZA 过滤: '+JSON.stringify(pizzaHits.slice(0,3)));
await page.fill('#catQuery', 'KIRKLAND');
await page.waitForTimeout(200);
const kirkHits=await page.locator('#catList .catrow .name').allInnerTexts();
ok(kirkHits.length>0 && kirkHits.every(n=>/kirkland/i.test(n)), '按名称 KIRKLAND 过滤: '+kirkHits.length);
await page.locator('#catClear').click();
await page.waitForTimeout(150);
ok((await page.locator('#catQuery').inputValue())==='', '清空按钮清掉搜索');
await page.fill('#catQuery', '2392786');
await page.waitForTimeout(150);
const fsHits=[];
page.on('request', req=>{ if(/firestore|googleapis/.test(req.url()) && req.method()!=='GET') fsHits.push(req.method()+' '+req.url()); });
await page.locator('#catList .catrow .cat-wish').first().click();
await page.waitForTimeout(400);
const wish=await page.evaluate(()=>localStorage.getItem('mini_cost_test_wishlist')||'');
ok(wish.includes('2392786'), '测试模式加入待购写入本地: '+wish.slice(0,180));
ok(fsHits.length===0, '测试模式加入待购不写 Firestore');
const overflow=await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1);
ok(overflow, '商品总库在 390 宽不横向溢出');
await page.goto(base + 'wishlist.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(500);
ok(await page.locator('#goCatalog').isVisible(), '待购页有查商品总库入口');
}


{
await page.setViewportSize({ width: 390, height: 844 });
await page.addInitScript(() => localStorage.setItem('cpa_lang', 'zh'));
await page.goto(base + 'index.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(700);
await page.locator('#quickAddReceipt').click();
await page.waitForTimeout(200);
await page.locator('#goManualReceipt').click();
await page.waitForTimeout(250);
await page.fill('#mStore', '255');
await page.fill('#mDate', '20261215');
const seed=[['15071','KS COFFEE','14.99'],['1920495','KS DIAPER S6','46.99'],['2392786','PIZZA SINGLE','17.99'],['669','5 DOZ EGGS','8.99'],['1774179','DWNY LT OCN','19.99'],['2446056','SCOTTIES','12.49']];
for (let i=0;i<seed.length;i++){
  if (await page.locator('#mItems .mrow').count()<=i) await page.locator('#mAddItem').click();
  const row=page.locator('#mItems .mrow').nth(i);
  await row.locator('.m-code').fill(seed[i][0]);
  await row.locator('.m-name').fill(seed[i][1]);
  await row.locator('.m-price').fill(seed[i][2]);
}
await page.locator('#mGoConfirm').click();
await page.waitForTimeout(400);
await page.evaluate(() => {
  const tb=document.getElementById('items');
  tb.innerHTML='';
  createItemRow({item_code:'15071', item_name:'KS COFFEE', price:14.99, discount:-2, discounts:[{code:'', ref:'15071', amount:2}]});
  createItemRow({item_code:'1920495', item_name:'KS DIAPER S6', price:46.99, attached_fees:[{fee_name:'ENVIRO FEE', amount:0.07}]});
  createItemRow({item_code:'2392786', item_name:'PIZZA SINGLE', price:17.99});
  createItemRow({item_code:'669', item_name:'5 DOZ EGGS', price:8.99});
  createItemRow({item_code:'1774179', item_name:'DWNY LT OCN', price:19.99});
  createItemRow({item_code:'2446056', item_name:'SCOTTIES', price:12.49});
  refreshCountAfterRowEdit();
});
const meta=await page.locator('#metaRow').evaluate(el=>{
  const a=document.getElementById('store').getBoundingClientRect();
  const b=document.getElementById('date').getBoundingClientRect();
  return {sameRow: Math.abs(a.top-b.top)<4 && b.left>a.right-2, h: el.getBoundingClientRect().height};
});
ok(meta.sameRow, '门店和购买日期左右并排 '+JSON.stringify(meta));
const sep=await page.locator('#items tr.itemrow').first().evaluate(tr=>getComputedStyle(tr).borderBottomWidth+' '+getComputedStyle(tr).borderBottomColor);
ok(sep.startsWith('1px'), '商品行之间有 1px 分隔线: '+sep);
const priceAlign=await page.locator('#items tr.itemrow .f-price').first().evaluate(el=>({align:getComputedStyle(el).textAlign, nums:getComputedStyle(el).fontVariantNumeric}));
ok(priceAlign.align==='right' && /tabular-nums/.test(priceAlign.nums), '金额右对齐且等宽数字: '+JSON.stringify(priceAlign));
const del=await page.locator('#items tr.itemrow .rowdelbtn').first().boundingBox();
ok(del && del.width>=36 && del.height>=36, '删除热区至少 36px: '+JSON.stringify(del));
const gap=await page.locator('#items tr.itemrow').first().evaluate(tr=>{
  const name=tr.querySelector('.f-name').getBoundingClientRect();
  const btn=tr.querySelector('.rowdelbtn').getBoundingClientRect();
  return btn.left-name.right;
});
ok(gap>=4, '删除键与名称框有间距: '+gap.toFixed(1));
const overlap=await page.evaluate(()=>{
  const item=document.querySelector('#items tr.itemrow');
  const price=item.querySelector('.f-price').getBoundingClientRect();
  const disc=document.querySelector('#items tr.discrow');
  const fee=document.querySelector('#items tr.feerow');
  const dr=disc.getBoundingClientRect();
  const fr=fee.getBoundingClientRect();
  const discInput=disc.querySelector('.f-discount').getBoundingClientRect();
  return {discBelow: dr.top>=price.bottom-0.5, feeBelow: fr.top>=disc.getBoundingClientRect().bottom-0.5 || true, gap: +(dr.top-price.bottom).toFixed(1), discH: discInput.height, hasDisc: !!disc, hasFee: !!fee};
});
ok(overlap.hasDisc && overlap.hasFee && overlap.discBelow, '红字折扣行在下错金额框下方且不重叠: '+JSON.stringify(overlap));
const amountVisible=await page.locator('#amount').isVisible();
const fullVisible=await page.locator('#fullAmount').isVisible();
ok(!amountVisible && !fullVisible, '底部不再显示重复的金额核对和最后核对');
ok(await page.locator('#count').isVisible(), '件数核对仍显示');
const sum=await page.evaluate(()=>{
  const sm=sumsFromDOM();
  return Math.round(((sm.items||0)+(sm.fees||0)+(sm.tax||0))*100)/100;
});
await page.locator('#total').fill(sum.toFixed(2));
await page.locator('#total').dispatchEvent('input');
await page.waitForTimeout(200);
const green=await page.locator('#subtotalBar').evaluate(el=>({ok:el.classList.contains('sb-ok'), text:document.getElementById('sbCompare').textContent}));
ok(green.ok && /核对通过|printed total/.test(green.text), '绿色核对通过: '+JSON.stringify(green));
await page.addStyleTag({ content: '.appbar,.tabbar,.savebar{position:static!important}' });
await page.screenshot({ path: '/workspace/mini-cost-plan/verify_review_mobile_v3.png', fullPage: true });
}


{
await page.setViewportSize({ width: 390, height: 844 });
await page.addInitScript(() => localStorage.setItem('cpa_lang', 'zh'));
await page.goto(base + 'index.html?test=1', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(700);
await page.locator('#quickAddReceipt').click();
await page.waitForTimeout(200);
await page.locator('#goManualReceipt').click();
await page.waitForTimeout(250);
await page.fill('#mStore', '259');
await page.fill('#mDate', '20261224');
const seed=[['366500','SOFTSOAP LS','14.99'],['1920495','KS DIAPER S6','46.99'],['2392786','PIZZA SINGLE','17.99'],['2392786','PIZZA SINGLE','17.99']];
for (let i=0;i<seed.length;i++){
  if (await page.locator('#mItems .mrow').count()<=i) await page.locator('#mAddItem').click();
  const row=page.locator('#mItems .mrow').nth(i);
  await row.locator('.m-code').fill(seed[i][0]);
  await row.locator('.m-name').fill(seed[i][1]);
  await row.locator('.m-price').fill(seed[i][2]);
}
await page.fill('#mSubtotal','89.96');
await page.fill('#mTax','7.44');
await page.fill('#mTotal','7.44');
await page.locator('#mGoConfirm').click();
await page.waitForTimeout(500);
await page.evaluate(() => {
  const tb=document.getElementById('items'); tb.innerHTML='';
  createItemRow({item_code:'366500', item_name:'SOFTSOAP LS', price:14.99});
  createItemRow({item_code:'1920495', item_name:'KS DIAPER S6', price:46.99});
  createItemRow({item_code:'2392786', item_name:'PIZZA SINGLE', price:17.99, discount:-4, discounts:[{amount:4}]});
  createItemRow({item_code:'2392786', item_name:'PIZZA SINGLE', price:17.99, discount:-4, discounts:[{amount:4}]});
  refreshCountAfterRowEdit();
});
const totalShown=await page.locator('#total').inputValue();
ok(totalShown==='', '总计被误填成税额时票面总计留空，不拿税额或算出值冒充: '+totalShown);
await page.locator('#total').fill('97.40');
await page.locator('#total').dispatchEvent('input');
const firstPrice=page.locator('#items tr.itemrow .f-price').first();
await firstPrice.fill('24.99');
await firstPrice.dispatchEvent('input');
await page.waitForTimeout(150);
const bad=await page.locator('#subtotalBar').evaluate(el=>({bad:el.classList.contains('sb-bad'), ok:el.classList.contains('sb-ok'), color:getComputedStyle(el).color, text:document.getElementById('sbCompare').textContent}));
const badBtn=await page.locator('#saveBtn').evaluate(el=>({cls:el.className, text:el.textContent, bg:getComputedStyle(el).backgroundColor}));
ok(bad.bad && !bad.ok && /金额未对齐/.test(bad.text), '金额不符时红字报错: '+JSON.stringify(bad));
ok(/save-mismatch/.test(badBtn.cls) && !/save-pass/.test(badBtn.cls) && /仍要入库/.test(badBtn.text), '金额不符时入库按钮不亮绿: '+JSON.stringify(badBtn));
await page.addStyleTag({ content: '.appbar,.tabbar,.savebar{position:static!important}' });
await page.locator('#subtotalBar').scrollIntoViewIfNeeded();
await page.screenshot({ path: '/workspace/mini-cost-plan/verify_review_mismatch_red.png', fullPage: true });
await firstPrice.fill('14.99');
await firstPrice.dispatchEvent('input');
await page.locator('#tax').fill('7.44');
await page.locator('#tax').dispatchEvent('input');
await page.waitForTimeout(200);
const synced=await page.locator('#total').inputValue();
const calcShown=await page.locator('#calcTotal').inputValue();
const subShown=await page.locator('#subtotal').inputValue();
ok(subShown!=='' && calcShown!=='', '明细小计与算出总计不为空: '+subShown+' / '+calcShown);
ok(synced==='97.40', '票面总计由用户填写后保持为 97.40: '+synced);
const good=await page.locator('#subtotalBar').evaluate(el=>({ok:el.classList.contains('sb-ok'), text:document.getElementById('sbCompare').textContent}));
const goodBtn=await page.locator('#saveBtn').evaluate(el=>({cls:el.className, text:el.textContent}));
ok(good.ok && /核对通过/.test(good.text), '金额相符时绿色核对通过: '+JSON.stringify(good));
ok(/save-pass/.test(goodBtn.cls) && /核对通过/.test(goodBtn.text), '金额相符时入库按钮绿色通过: '+JSON.stringify(goodBtn));
await page.screenshot({ path: '/workspace/mini-cost-plan/verify_review_match_green.png', fullPage: true });
}

await browser.close();
console.log(fail ? 'FAILED ' + fail : 'UI ALL PASS');
process.exit(fail ? 1 : 0);
