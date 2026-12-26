import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '/workspace/costco-price-app-tests/node_modules/playwright/index.mjs';

const DOCS = path.resolve('docs');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  let fp = path.join(DOCS, urlPath === '/' ? 'index.html' : urlPath);
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); res.end('Not found'); return; }
  const ext = path.extname(fp);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fp).pipe(res);
});

let passed = 0, failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('PASS', msg); }
  else { failed++; console.error('FAIL', msg); }
}

await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = 'http://127.0.0.1:' + port;

const browser = await chromium.launch({ headless: true });
const errors = [];

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  page.on('dialog', d => d.accept());
  page.on('pageerror', e => { console.error('PAGEERROR:', e.message); errors.push('pageerror: ' + e.message); });
  page.on('console', m => {
    if (m.type() === 'error' && !/gstatic|firebase|ERR_NAME_NOT_RESOLVED|Failed to fetch/.test(m.text())) {
      errors.push('console.error: ' + m.text());
    }
  });

  // 1. Open index.html?test=1 -> verify 4 bottom tabs including 社区
  await page.goto(baseUrl + '/index.html?test=1', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#tabbar a.tab');
  const tabTexts = await page.locator('#tabbar a.tab').allInnerTexts();
  ok(tabTexts.length === 4 && tabTexts.some(t => t.includes('社区')), '底部 4 标签包含「社区」: ' + tabTexts.join(' | '));

  // 2. Navigate to community.html?test=1 via tab click
  await page.locator('#tabbar a.tab[data-tab="community"]').click();
  await page.waitForURL(/community.html/);
  await page.waitForSelector('.wf-card');

  // Verify 8 channel tabs & no Costco trademark
  const chTexts = await page.locator('#channelBar .ch-tab').allInnerTexts();
  ok(chTexts.length === 8, '顶部横向频道栏包含 8 个大温门店频道');
  ok(chTexts.every(t => !/costco/i.test(t)), '所有频道名称不含 Costco 商标');

  // Verify 255 Coquitlam active & page 1 loads 6 cards
  const page1Count = await page.locator('#waterfall .wf-card').count();
  ok(page1Count === 6, '255 高贵林首屏瀑布流加载 6 张卡片: ' + page1Count);

  // Verify card content (price, discount pink pill, confirm count, nickname, relative time)
  const firstCardText = await page.locator('#waterfall .wf-card').first().innerText();
  ok(firstCardText.includes('$') && firstCardText.includes('省 $') && firstCardText.includes('位网友实拍确认') && firstCardText.includes('@'), '瀑布流卡片包含现价/原价/折扣/确认人数/昵称: ' + firstCardText.replace(/\n/g, ' '));

  // 3. Load more pagination -> page 2 brings total to 8
  await page.click('#loadMoreBtn');
  await page.waitForTimeout(200);
  const page2Count = await page.locator('#waterfall .wf-card').count();
  ok(page2Count === 8, '上滑/点击加载更多后展示全部 8 条帖子: ' + page2Count);
  const endVisible = await page.locator('#loadMoreEnd').isVisible();
  ok(endVisible, '全部加载后显示「已显示全部」提示');

  // 4. Refresh button resets to page 1 (6 cards)
  await page.click('#refreshFeedBtn');
  await page.waitForTimeout(300);
  const afterRefresh = await page.locator('#waterfall .wf-card').count();
  ok(afterRefresh === 6, '刷新后重置回首屏 6 条卡片: ' + afterRefresh);

  // 5. Switch to 552 channel -> coming soon notice, then click back to 255
  await page.locator('.ch-tab[data-ch="552"]').click();
  await page.waitForTimeout(150);
  ok(await page.locator('#channelNotice').isVisible(), '切换未开放频道显示友好提示');
  await page.click('#backTo255Btn');
  await page.waitForSelector('#waterfall .wf-card');
  ok((await page.locator('#waterfall .wf-card').count()) === 6, '一键返回 255 频道成功');

  // 6. Nickname registration & rename in UI
  await page.click('#nickBtn');
  await page.waitForSelector('#nickSheet.open');
  await page.fill('#nickInput', '高贵林测试侠');
  await page.click('#nickSaveBtn');
  await page.waitForTimeout(400);
  ok((await page.locator('#nickBtn').innerText()).includes('@高贵林测试侠'), '昵称注册成功并更新顶栏');

  await page.click('#nickBtn');
  await page.waitForSelector('#nickSheet.open');
  await page.fill('#nickInput', '渥太华省钱王');
  await page.click('#nickSaveBtn');
  await page.waitForTimeout(400);
  ok((await page.locator('#nickBtn').innerText()).includes('@渥太华省钱王'), '昵称修改成功并更新顶栏');

  // 7. Card detail: confirm +1 & add comment
  await page.locator('#waterfall .wf-card').first().click();
  await page.waitForSelector('#detailSheet.open');
  const beforeConf = await page.locator('#detailConfirmBtn').innerText();
  await page.click('#detailConfirmBtn');
  await page.waitForTimeout(200);
  const afterConf = await page.locator('#detailConfirmBtn').innerText();
  ok(beforeConf !== afterConf && afterConf.includes('已确认'), '帖子详情「确认 +1」生效: ' + afterConf);

  await page.fill('#detailCommentInput', '我也刚在 255 看到啦！');
  await page.click('#detailCommentSend');
  await page.waitForTimeout(200);
  const commentHtml = await page.locator('#detailCommentList').innerText();
  ok(commentHtml.includes('@渥太华省钱王') && commentHtml.includes('我也刚在 255 看到啦！'), '详情页匿名昵称评论成功');
  await page.locator('[data-close-comm="detailSheet"]').click();

  // 8. Post Composer: no GPS requirement, no 500m block
  await page.click('#fabPostBtn');
  await page.waitForSelector('#composeSheet.open');
  ok((await page.locator('#gpsBox').count()) === 0, '发帖弹窗不再显示 GPS 定位校验区块');
  ok(!(await page.locator('#composeSheet').innerText()).includes('500 米'), '发帖弹窗不再出现 500 米近店提示');
  ok(await page.evaluate(() => window.CommunityCore.GPS_CHECK_ENABLED === false), 'GPS_CHECK_ENABLED 为 false');

  // Mock a far location and deny geolocation: posting must still succeed without asking for GPS
  await page.evaluate(() => {
    window.__geoCalls = 0;
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (_ok, err) => {
          window.__geoCalls++;
          if (err) err({ code: 1 });
        }
      }
    });
  });
  await page.selectOption('#postSource', '论坛实拍');
  await page.fill('#postCode', '776655');
  await page.fill('#postName', 'KIRKLAND 烤鸡');
  await page.fill('#postOrig', '9.99');
  await page.fill('#postCurr', '7.99');
  await page.fill('#postUntil', '2026-12-31');
  await page.click('#submitPostBtn');
  await page.waitForTimeout(350);
  const geoCalls = await page.evaluate(() => window.__geoCalls || 0);
  ok(geoCalls === 0, '发布「论坛实拍」没有调用定位: calls=' + geoCalls);
  const topCardText = await page.locator('#waterfall .wf-card').first().innerText();
  ok(topCardText.includes('KIRKLAND 烤鸡') && topCardText.includes('@渥太华省钱王'), '不经 GPS 也能发布「论坛实拍」并置顶显示在 255 瀑布流');
  ok(!topCardText.includes('500 米') && !topCardText.includes('近店'), '发布后的卡片没有 500 米拦截或近店角标');
  const sheetStillOpen = await page.locator('#composeSheet.open').count();
  ok(sheetStillOpen === 0, '发布成功后发帖弹窗已关闭');

  // 调价分享 also posts without GPS
  await page.click('#fabPostBtn');
  await page.waitForSelector('#composeSheet.open');
  await page.selectOption('#postSource', '调价分享');
  await page.fill('#postCode', '776656');
  await page.fill('#postName', 'KIRKLAND 烤鸡分享');
  await page.fill('#postOrig', '9.99');
  await page.fill('#postCurr', '7.99');
  await page.click('#submitPostBtn');
  await page.waitForTimeout(350);
  const shareCard = await page.locator('#waterfall .wf-card').first().innerText();
  ok(shareCard.includes('调价分享') && shareCard.includes('KIRKLAND 烤鸡分享'), '不经 GPS 也能发布「调价分享」');
  const stored = await page.evaluate(() => {
    const posts = JSON.parse(localStorage.getItem('mini_cost_v3_posts') || '[]');
    return posts.filter(p => p.item_code === '776655' || p.item_code === '776656').map(p => ({ code: p.item_code, source: p.source, gps_verified: p.gps_verified, gps_distance_m: p.gps_distance_m }));
  });
  ok(stored.length === 2 && stored.every(p => p.gps_verified === false && p.gps_distance_m === null), '新帖写入 gps_verified=false、gps_distance_m=null: ' + JSON.stringify(stored));

  // Mobile 390px overflow check on community.html
  const commOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  ok(!commOverflow, '社区页手机竖屏 390px 无横向溢出');

  // 9. Receipt Confirm Page: per-item 确认调价 + 分享到论坛 draft + actual Canvas member-number masking!
  await page.goto(baseUrl + '/index.html?test=1', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#tabbar a.tab');

  // Inject a synthetic receipt photo with a visible bright-red "Member 111812345678" in the header strip (y = 14%..19%)
  // and render a realistic receipt on confirmView
  const maskVerification = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 600; c.height = 900;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 600, 900);
    // Paint bright red header block simulating member number at y = 120..170 (13.3%..18.9% of 900)
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(80, 125, 440, 40);
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('Member 111812345678', 110, 154);
    ctx.fillText('2392786 PIZZA SINGLE 18.99', 60, 320);
    window.__lastReceiptPhotoDataUrl = c.toDataURL('image/png');

    // Render confirm view with 1 product + 1 discount + 1 fee
    render({
      store_code: '255',
      purchase_date: '2026-12-25',
      product_count: 1,
      expected_item_count: 1,
      subtotal: 14.06,
      tax: 0.70,
      total: 14.76,
      items: [
        {
          item_code: '2392786',
          item_name: 'PIZZA SINGLE',
          price: 18.99,
          discounts: [{ code: '0000368416', ref: '2392786', amount: -5.00 }],
          attached_fees: [{ fee_name: 'ENVIRO FEE', amount: 0.07 }]
        }
      ]
    }, 'COQUITLAM #255\nMember 111812345678\n2392786 PIZZA SINGLE 18.99\n0000368416 /2392786 5.00-\nENVIRO FEE 0.07');
    return true;
  });
  ok(maskVerification === true, '小票确认页载入测试小票与含会员号示例图片成功');

  // Verify receipt display order preserved: itemrow -> discrow -> feerow -> totals at bottom
  const orderOk = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#items tr')).map(r => r.className);
    const itemsTable = document.querySelector('#confirmView table.items');
    const totalInput = document.getElementById('total');
    const totalsAfterItems = !!(itemsTable.compareDocumentPosition(totalInput) & Node.DOCUMENT_POSITION_FOLLOWING);
    return rows.length === 3 && rows[0].includes('itemrow') && rows[1].includes('discrow') && rows[2].includes('feerow') && totalsAfterItems;
  });
  ok(orderOk, '严格保留小票显示规则：商品在前 → 折扣/费用紧跟其下 → 小计总计在最后');

  // Click 确认调价 -> transitions to 已确认 and shows 分享到论坛
  const adjBtn = page.locator('#items tr.itemrow .adj-confirm-btn').first();
  const shareBtn = page.locator('#items tr.itemrow .adj-share-btn').first();
  ok((await adjBtn.getAttribute('data-adj-state')) === 'unconfirmed', '商品行初始调价状态为未确认');
  ok(!(await shareBtn.isVisible()), '未确认前隐藏「分享到论坛」按钮');

  await adjBtn.click();
  await page.waitForTimeout(150);
  ok((await adjBtn.getAttribute('data-adj-state')) === 'confirmed', '点击「确认调价」切换为已确认状态');
  ok(await shareBtn.isVisible(), '已确认后显示「分享到论坛」按钮');

  // Click 分享到论坛 -> opens draft sheet with auto-masked receipt image!
  await shareBtn.click();
  await page.waitForSelector('#v3DraftSheet.open');
  const draftSum = await page.locator('#v3DraftSummary').innerText();
  ok(draftSum.includes('2392786') && draftSum.includes('18.99') && draftSum.includes('13.99') && draftSum.includes('5.00') && draftSum.includes('调价分享') && draftSum.includes('255 高贵林'), '调价分享草稿带入品号/原价/现价/折扣额/已省金额/255频道/来源标记');

  // Verify actual Canvas pixel redaction on the masked image!
  const pixelMasked = await page.evaluate(async () => {
    const img = document.getElementById('v3DraftImg');
    if (!img || !img.src) return { ok: false, reason: 'no src' };
    await new Promise(r => { if (img.complete) r(); else img.onload = r; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    // Sample pixel at (100, 145) which was bright red (#ff0000) before masking!
    const px = ctx.getImageData(100, 145, 1, 1).data;
    // #1e293b is rgb(30, 41, 59) — red channel should be very low (<80), NOT 255!
    return { ok: px[0] < 80 && px[1] < 80 && px[2] < 100, rgba: Array.from(px), w: c.width, h: c.height };
  });
  ok(pixelMasked.ok, '小票截图会员号区域实测像素已打码遮盖 (rgba=' + JSON.stringify(pixelMasked.rgba) + ')');

  // Click 前往社区发布草稿 -> lands on community.html?draft=1&test=1 with composer auto-opened & prefilled!
  await page.click('#v3DraftGoBtn');
  await page.waitForURL(u => u.pathname.endsWith('/community.html') && u.searchParams.get('draft') === '1', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#composeSheet.open');
  const prefillCode = await page.locator('#postCode').inputValue();
  const prefillSrc = await page.locator('#postSource').inputValue();
  const prefillPreviewVisible = await page.locator('#postPhotoPreview').isVisible();
  ok(prefillCode === '2392786' && prefillSrc === '调价分享' && prefillPreviewVisible, '跳转社区自动打开草稿并带入品号、来源「调价分享」与已打码小票图');

  // Submit 调价分享 draft without GPS
  await page.click('#submitPostBtn');
  await page.waitForTimeout(350);
  const sharedCard = await page.locator('#waterfall .wf-card').first().innerText();
  ok(sharedCard.includes('调价分享') && sharedCard.includes('PIZZA SINGLE'), '调价分享草稿成功发布到 255 频道信息流');

  ok(errors.length === 0, '全程零 JS 控制台与页面报错' + (errors.length ? ' (' + errors.join('; ') + ')' : ''));
} finally {
  await browser.close();
  server.close();
}

console.log('SUMMARY: ' + passed + '/' + (passed + failed) + ' passed, ' + failed + ' failed');
process.exit(failed > 0 ? 1 : 0);
