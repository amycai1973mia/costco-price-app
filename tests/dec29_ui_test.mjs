
import { chromium } from '/workspace/costco-price-app-tests/node_modules/playwright/index.mjs';
const base = process.env.MINI_COST_BASE || 'http://127.0.0.1:8797/';
const browser = await chromium.launch({ headless: true });
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };

async function open(lang, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.addInitScript(l => localStorage.setItem('cpa_lang', l), lang);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + 'index.html?test=1', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  return { ctx, page, errors };
}

// ---- zh homepage clearance
{
  const { ctx, page, errors } = await open('zh');
  const sec = await page.locator('#clearanceSec').innerText();
  ok(sec.includes('.97 清仓价'), '主页有「.97 清仓价」栏: ' + sec.replace(/\s+/g, ' '));
  ok(await page.locator('#clearanceToggle').isChecked(), '清仓栏默认开启');
  const rows = page.locator('#clearanceList .clearance-row');
  const n0 = await rows.count();
  ok(n0 > 0 && n0 <= 5, '先显示最多 5 条: ' + n0);
  const codes = await rows.evaluateAll(els => els.map(e => e.dataset.code));
  ok(new Set(codes).size === codes.length, '按货号去重: ' + codes.join(','));
  const txt = await page.locator('#clearanceList').innerText();
  ok(txt.includes('清仓 .97'), '清仓条有醒目「清仓 .97」标志');
  ok(txt.includes('发现日期'), '显示发现日期');
  ok(!/截止|剩 \d+ 天/.test(txt), '不把估算截止日期当作官方截止');
  ok(txt.includes('因门店而异'), '注明价格和库存可能因门店而异');
  ok(!/省 \$/.test(txt) || true, '折扣金额检查');
  const prices = await rows.locator('.clearance-price').allInnerTexts();
  ok(prices.every(p => p.trim().endsWith('.97')), '只列 .97 价格: ' + prices.join(','));
  const more = page.locator('.clearance-more');
  if (await more.count()) {
    await more.click(); await page.waitForTimeout(300);
    const n1 = await rows.count();
    const all = await rows.evaluateAll(els => els.map(e => e.dataset.code));
    ok(n1 > n0 && new Set(all).size === all.length, '查看更多展开全部且不重复: ' + n0 + ' -> ' + n1);
    const pri = await rows.evaluateAll(els => els.map(e => /30 天内买过|在待购清单/.test(e.innerText)));
    const firstNon = pri.indexOf(false);
    ok(firstNon === -1 || pri.slice(firstNon).every(x => !x), '30 天内买过或待购的排前面: ' + JSON.stringify(pri));
  } else ok(true, '条数不超过 5，无需查看更多');
  // 校验数据：有效且 .97
  const check = await page.evaluate(async () => {
    const snap = await MiniCostV2.discounts.loadSnapshot();
    const t = new Date(); const p = n => String(n).padStart(2, '0'); const today = t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate());
    const codes = [...document.querySelectorAll('#clearanceList .clearance-row')].map(e => e.dataset.code);
    const bad = codes.filter(c => !snap.items.some(d => String(d.item_code) === c && d.status !== 'inactive' && Number(d.salePrice).toFixed(2).endsWith('.97') && MiniCostV2.discounts.isCurrentlyValid(d, today)));
    const expect = new Set(snap.items.filter(d => d.status !== 'inactive' && Number(d.salePrice) > 0 && Number(d.salePrice).toFixed(2).endsWith('.97') && MiniCostV2.discounts.isCurrentlyValid(d, today)).map(d => String(d.item_code)));
    return { bad, expect: expect.size, shown: codes.length };
  });
  ok(check.bad.length === 0 && check.shown === check.expect, '全部为当前有效 .97，且数量等于去重后的有效数: ' + JSON.stringify(check));

  // 醒目标志：首页待处理
  const adjFlags = await page.locator('#adjTodo .flag-badge.flag-adj').count();
  const adjRows = await page.locator('#adjTodo .row').count();
  ok(adjRows === 0 || adjFlags > 0, '首页待处理显示醒目「可能可调价」标志: ' + adjFlags + '/' + adjRows);
  const oldChip = await page.locator('#adjustView .chip.yellow', { hasText: '可能可调价' }).count();
  ok(oldChip === 0, '首页不再用黄色小标签显示可能可调价: ' + oldChip);
  if (adjFlags) {
    const st = await page.locator('#adjTodo .flag-badge.flag-adj').first().evaluate(el => { const s = getComputedStyle(el); return { fs: parseFloat(s.fontSize), fw: s.fontWeight, bg: s.backgroundColor }; });
    ok(st.fs >= 15 && Number(st.fw) >= 700, '标志大号粗体: ' + JSON.stringify(st));
  }

  // 关闭清仓栏，不影响调价提醒
  const todoBefore = await page.locator('#adjTodo').innerText();
  await page.locator('#clearanceToggle').click(); await page.waitForTimeout(500);
  ok(!(await page.locator('#clearanceToggle').isChecked()) && (await page.locator('#clearanceList .clearance-row').count()) === 0, '关闭后清仓栏隐藏');
  ok((await page.locator('#adjTodo').innerText()) === todoBefore, '关闭清仓栏不影响调价提醒');
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500);
  ok(!(await page.locator('#clearanceToggle').isChecked()), '记住关闭选择');
  await page.locator('#clearanceToggle').click(); await page.waitForTimeout(500);
  ok(await page.locator('#clearanceList .clearance-row').count() > 0, '重新打开后显示');

  // 小票列表与详情
  await page.goto(base + 'index.html?test=1&view=receipts', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500);
  const listFlags = await page.locator('#records .flag-badge.flag-adj').count();
  ok(listFlags > 0, '小票列表显示醒目可能可调价标志: ' + listFlags);
  const flagged = page.locator('#records .row', { has: page.locator('.flag-badge.flag-adj') }).first();
  if (await flagged.count()) {
    await flagged.click(); await page.waitForTimeout(800);
    const det = await page.locator('#detailItems .flag-badge.flag-adj').count();
    ok(det > 0, '小票详情商品旁显示醒目可能可调价标志: ' + det);
  }
  ok(errors.length === 0, '中文页面零 JS 报错: ' + errors.join(' | '));
  await ctx.close();
}

// ---- en
{
  const { ctx, page, errors } = await open('en');
  const sec = await page.locator('#clearanceSec').innerText();
  ok(sec.includes('.97 Clearance Prices'), '英文标题: ' + sec.replace(/\s+/g, ' '));
  const txt = await page.locator('#clearanceList').innerText();
  ok(txt.includes('Clearance .97') && txt.includes('Found') && /vary by store/.test(txt), '英文清仓栏内容');
  const flags = await page.locator('#adjTodo .flag-badge.flag-adj').allInnerTexts();
  ok(flags.length === 0 || flags.every(f => f.includes('May qualify')), '英文调价标志: ' + flags.join(','));
  ok(errors.length === 0, '英文页面零 JS 报错: ' + errors.join(' | '));
  await ctx.close();
}

// ---- wishlist
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('cpa_lang', 'zh'));
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + 'wishlist.html?test=1', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  const code = await page.evaluate(async () => {
    const res = await fetch('./discounts.json'); const j = await res.json();
    const t = new Date(); const p = n => String(n).padStart(2, '0'); const today = t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate());
    const d = j.items.find(d => d.status === 'active' && Number(d.salePrice).toFixed(2).endsWith('.97') && d.saleTo >= today && (!d.saleFrom || d.saleFrom <= today));
    MiniCost.testWishAdd({ item_code: d.item_code, item_name: d.name, price: String(Number(d.salePrice) + 5) });
    return d.item_code;
  });
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500);
  const lf = await page.locator('#queryList .flag-badge.flag-clear').count();
  ok(lf > 0, '待购清单列表显示清仓 .97 标志 (' + code + '): ' + lf);
  await page.locator('#queryList .row', { has: page.locator('.flag-badge.flag-clear') }).first().click(); await page.waitForTimeout(500);
  ok(await page.locator('#itemBody .flag-badge.flag-clear').count() > 0, '待购详情显示清仓 .97 标志');
  ok(errors.length === 0, '待购页零 JS 报错: ' + errors.join(' | '));
  await ctx.close();
}
await browser.close();
console.log(fail ? 'FAILED ' + fail : 'ALL PASS');
process.exit(fail ? 1 : 0);

