import { chromium } from '/workspace/costco-price-app-tests/node_modules/playwright/index.mjs';

const base = process.env.MINI_COST_BASE || 'http://127.0.0.1:8765/';
const browser = await chromium.launch({ headless: true });
let pass = 0, fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) pass++; else fail++; };

const errors = [];
function attachErrors(p, tag) {
  p.on('pageerror', e => errors.push(tag + ' pageerror: ' + e.message));
  p.on('console', m => {
    if (m.type() === 'error' && !m.text().includes('firestore') && !m.text().includes('googleapis')) {
      errors.push(tag + ' console.error: ' + m.text());
    }
  });
}

try {
  // ===== 1. Owner Admin Desktop (1280x800) & Mobile (390x844) =====
  const adminPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  attachErrors(adminPage, 'admin');

  // 1a. Without ?test=1: Auth Gate is shown, adminApp is hidden
  await adminPage.goto(base + 'admin.html', { waitUntil: 'domcontentloaded' });
  await adminPage.waitForTimeout(800);
  ok(await adminPage.locator('#authGate').isVisible(), 'admin.html 默认显示白名单登录门禁');
  ok(await adminPage.locator('#adminApp').isHidden(), 'admin.html 未验证老板前隐藏全部后台内容');

  // 1b. With ?test=1: Sample Data badge + 4 peer views + filters + JSON export
  await adminPage.goto(base + 'admin.html?test=1', { waitUntil: 'networkidle' });
  await adminPage.waitForTimeout(500);
  ok(await adminPage.locator('#adminApp').isVisible(), 'admin.html?test=1 展示完整交互原型');
  ok(await adminPage.locator('#samplePill').isVisible(), 'admin.html?test=1 显示「示例数据 / Sample Data」徽章');
  const dashText = await adminPage.locator('#view-dashboard').innerText();
  ok(dashText.includes('仅汇总脱敏计数') && dashText.includes('总客户数'), '数据看板含脱敏隐私说明与核心指标');
  await adminPage.screenshot({ path: '/workspace/mini-cost-plan/verify_v2_admin_desktop.png', fullPage: false });

  // Switch to Cloud Discounts view
  await adminPage.click('.navtab[data-tab="discounts"]');
  await adminPage.waitForTimeout(300);
  const discRows = await adminPage.locator('#discTbody tr').count();
  ok(discRows > 0, '云端折扣总库成功载入 discounts.json (' + discRows + ' 行/页)');
  await adminPage.fill('#discSearch', '525');
  await adminPage.waitForTimeout(200);
  ok((await adminPage.locator('#discTbody').innerText()).includes('525'), '云端折扣总库支持按货号筛选');
  await adminPage.fill('#discSearch', '');
  await adminPage.click('#exportDiscBtn');
  await adminPage.waitForTimeout(200);
  const exportedDisc = await adminPage.evaluate(() => window.__lastExportedDiscounts);
  ok(exportedDisc && exportedDisc.count > 800 && Array.isArray(exportedDisc.items), '一键导出 discounts.json 结构完整 (' + (exportedDisc && exportedDisc.count) + ' 条)');

  // Switch to Master Catalog view
  await adminPage.click('.navtab[data-tab="catalog"]');
  await adminPage.waitForTimeout(300);
  const catBadge = await adminPage.locator('#catCountBadge').innerText();
  ok(catBadge.includes('1278'), '总项目表对接 1,278 条真实商品数据: ' + catBadge);
  await adminPage.click('#exportCatBtn');
  await adminPage.waitForTimeout(200);
  const exportedCat = await adminPage.evaluate(() => window.__lastExportedCatalog);
  ok(exportedCat && exportedCat.count >= 1278, '一键导出 catalog.json 成功');

  // Switch to Discrepancy Samples view & toggle status
  await adminPage.click('.navtab[data-tab="samples"]');
  await adminPage.waitForTimeout(200);
  const beforeBtn = await adminPage.locator('#sampTbody [data-samp-toggle="0"]').innerText();
  await adminPage.click('#sampTbody [data-samp-toggle="0"]');
  await adminPage.waitForTimeout(200);
  const afterBtn = await adminPage.locator('#sampTbody [data-samp-toggle="0"]').innerText();
  ok(beforeBtn !== afterBtn, '异常样本纠错状态切换成功 (' + beforeBtn + ' -> ' + afterBtn + ')');

  // Bilingual toggle
  await adminPage.click('#langToggle');
  await adminPage.waitForTimeout(200);
  ok((await adminPage.locator('.navtab[data-tab="dashboard"]').innerText()).includes('Dashboard'), '老板后台支持中英双语切换');

  // Mobile 390x844 overflow check for admin
  await adminPage.setViewportSize({ width: 390, height: 844 });
  await adminPage.waitForTimeout(200);
  const adminOverflow = await adminPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  ok(!adminOverflow, '老板后台手机竖屏 390px 无横向溢出');
  await adminPage.close();

  // ===== 2. Customer Frontend v2 (390x844 Mobile) =====
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
  attachErrors(page, 'frontend');

  // Zero admin links in customer frontend
  await page.goto(base + 'index.html?test=1', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const adminLinks = await page.locator('a[href*="admin"]').count();
  ok(adminLinks === 0, '客户首页零露出老板后台入口');

  // Focused Home: silent discounts.json loaded, no 884-item dump, 3 focused sections + toggle
  const cachedDisc = await page.evaluate(() => JSON.parse(localStorage.getItem('mc_discounts_cache_v1') || 'null'));
  ok(cachedDisc && cachedDisc.count > 800, '客户端静默拉取并缓存 discounts.json (' + (cachedDisc && cachedDisc.count) + ' 条)');

  const homeRows = await page.locator('#adjustView .row').count();
  ok(homeRows < 30, '主页绝不平铺全量折扣（当前仅 ' + homeRows + ' 行精选提醒）');

  // Add a wishlist item matching a known catalog discount (item_code 525) to verify Wishlist Deals module
  await page.evaluate(() => {
    if (window.MiniCost) MiniCost.testWishAdd({ item_code: '525', item_name: 'Carnation Simply Hot Chocolate', price: 16.99, source: 'catalog' });
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  const wishDealsText = await page.locator('#wishDealsList').innerText();
  ok(wishDealsText.includes('525') && wishDealsText.includes('12.99'), '主页「待购清单打折」精准命中待购商品 525');
  ok(!wishDealsText.includes('正在打折') || wishDealsText.includes('近期有折扣记录'), '历史折扣遵循合规文案（不误称正在打折）');

  // Test Frequent Rebuy toggle switch
  ok(await page.locator('#frequentDealsToggle').isChecked(), '常买复购打折提醒默认开启');
  const freqOnText = await page.locator('#frequentDealsList').innerText();
  ok(freqOnText.includes('PIZZA SINGLE') && freqOnText.includes('买过 3 次'), '常买复购打折提醒自动筛出近 1 年买过 >=2 次且有折扣的常买品');
  await page.locator('#frequentDealsSec').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await page.screenshot({ path: '/workspace/mini-cost-plan/verify_v2_home_focused_deals.png', fullPage: false });

  await page.click('#frequentDealsToggle');
  await page.waitForTimeout(200);
  const freqOffText = await page.locator('#frequentDealsList').innerText();
  ok(freqOffText.includes('已关闭'), '常买复购打折提醒开关可一键关闭');
  await page.click('#frequentDealsToggle');

  // ===== 3. Receipts Page: Item History Search + IndexedDB Original Photo + >90d Cleanup =====
  await page.goto(base + 'index.html?test=1&view=receipts', { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);

  // Check sample photo auto-seeded in IndexedDB
  const statsTxt = await page.locator('#photoMgmtStats').innerText();
  ok(/[1-9]\d* 张/.test(statsTxt), '测试模式自动内置本机 IndexedDB 示例原票照片: ' + statsTxt);
  ok((await page.locator('#photoPrivacyHint').innerText()).includes('仅存本机，不上传云端'), '展示「原图仅存本机，不上传云端」说明');

  // Test >90d cleanup (inject 1 old 120-day photo, verify cleanup deletes ONLY old photo)
  const cleanResult = await page.evaluate(async () => {
    const oldTs = Date.now() - 120 * 86400000;
    await MiniCostV2.photos.savePhoto('old-photo-test', { dataUrl: 'data:image/jpeg;base64,/9j/4AAQ', width: 100, height: 100, bytes: 2048 }, oldTs);
    const before = await MiniCostV2.photos.photoStats();
    const deleted = await MiniCostV2.photos.cleanupOlderThan(90);
    const after = await MiniCostV2.photos.photoStats();
    return { before, deleted, after };
  });
  ok(cleanResult.deleted === 1 && cleanResult.after.count === cleanResult.before.count - 1 && cleanResult.after.count >= 1, '超 90 天旧照片一键清理只删旧图、保留近图');

  // Item history search: fuzzy name search + exact code search + time pills
  await page.fill('#historySearchInput', '695035');
  await page.waitForTimeout(300);
  const histExact = await page.locator('#historyResultCard').innerText();
  ok(histExact.includes('货号精准匹配') && histExact.includes('买过'), '小票顶部历史查询支持货号精准搜并实时汇总');

  // Click time pill 30d
  await page.click('#historyRangePills button[data-days="30"]');
  await page.waitForTimeout(200);
  ok(await page.locator('#historyRangePills button[data-days="30"]').evaluate(el => el.classList.contains('on')), '时间筛选胶囊 30 天切换正常');

  // Open original photo viewer from history result or first receipt
  await page.fill('#historySearchInput', 'KS');
  await page.waitForTimeout(300);
  const histFuzzy = await page.locator('#historyResultCard').innerText();
  ok(histFuzzy.includes('品名模糊匹配'), '小票顶部历史查询支持品名模糊搜');

  // Capture screenshot of Receipts History Search + Photo Viewer button
  await page.locator('#historySearchBox').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await page.screenshot({ path: '/workspace/mini-cost-plan/verify_v2_receipt_history_photo.png', fullPage: false });

  // Verify opening original photo lightbox on the first receipt
  const opened = await page.evaluate(async () => {
    const recs = MiniCost.testReceipts();
    return await MiniCostV2.photos.openViewer(recs[0].id, '测试原票照片');
  });
  await page.waitForTimeout(200);
  ok(opened && await page.locator('#photoViewerModal').isVisible(), '点击「查看原票照片」弹出本机原图大图弹层');
  await page.click('#pvClose');

  // Verify mobile overflow = false
  const frontOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  ok(!frontOverflow, '前台手机竖屏 390px 无横向溢出');


  // Step 1: logged-out normal entry must not block receipts search
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
  attachErrors(guest, 'guest');
  await guest.goto(base + 'index.html', { waitUntil: 'domcontentloaded' });
  await guest.waitForTimeout(2500);
  const overlay = guest.locator('#cloudLogin');
  const overlayCount = await overlay.count();
  let blocks = false;
  if (overlayCount) {
    const pos = await overlay.evaluate(el => getComputedStyle(el).position);
    blocks = pos === 'fixed';
  }
  ok(!blocks, '普通入口未登录不出现全屏登录遮罩');
  const receiptTab = guest.locator('#tabbar a.tab').filter({ hasText: /小票|Receipts/ });
  ok(await receiptTab.count() >= 1, '底部有小票 Tab');
  await receiptTab.first().click();
  await guest.waitForTimeout(500);
  ok(await guest.locator('#historySearchInput').isVisible(), '未登录点进小票页能看到顶部搜索框');
  const pills = await guest.locator('#historyRangePills .v2-pill').count();
  ok(pills === 4, '时间筛选 4 个按钮可见: ' + pills);
  await guest.fill('#historySearchInput', '披萨');
  await guest.waitForTimeout(300);
  ok(await guest.locator('#historySearchInput').inputValue() === '披萨', '未登录可操作搜索框');
  await guest.close();

  // Chinese fuzzy history search in test mode
  const zh = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
  attachErrors(zh, 'zhsearch');
  await zh.goto(base + 'index.html?test=1&view=receipts', { waitUntil: 'networkidle' });
  await zh.waitForTimeout(800);
  async function searchText(q) {
    await zh.fill('#historySearchInput', q);
    await zh.waitForTimeout(350);
    return await zh.locator('#historyResultCard').innerText();
  }
  const pizza = await searchText('披萨');
  ok(pizza.includes('PIZZA SINGLE'), '搜「披萨」命中 PIZZA SINGLE: ' + pizza.replace(/\s+/g,' ').slice(0, 160));
  const diaper = await searchText('尿布');
  ok(diaper.includes('DIAPER'), '搜「尿布」命中 KS DIAPER: ' + diaper.replace(/\s+/g,' ').slice(0, 160));
  const coffee = await searchText('咖啡');
  ok(coffee.includes('COFFEE'), '搜「咖啡」命中 KS COFFEE: ' + coffee.replace(/\s+/g,' ').slice(0, 160));
  const milk = await searchText('牛奶');
  ok(milk.includes('HOMO') || milk.includes('MILK') || milk.includes('牛奶'), '搜「牛奶」能命中牛奶记录: ' + milk.replace(/\s+/g,' ').slice(0, 160));
  await zh.close();

  const adm = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN' });
  attachErrors(adm, 'adminzh');
  await adm.goto(base + 'admin.html?test=1', { waitUntil: 'networkidle' });
  await adm.click('.navtab[data-tab="catalog"]');
  await adm.waitForTimeout(400);
  const zhCells = await adm.locator('#catTbody tr td:nth-child(4)').allInnerTexts();
  const filledZh = zhCells.filter(x => x.trim() && x.trim() !== '—');
  ok(filledZh.length > 0, '总项目表标准中文品名列不再全为 —（本页有中文 ' + filledZh.length + '/' + zhCells.length + '）');
  await adm.fill('#catSearch', '披萨');
  await adm.waitForTimeout(300);
  const catPizza = await adm.locator('#catTbody').innerText();
  ok(catPizza.includes('披萨'), '总项目表可按中文品名筛选披萨');
  await adm.close();


  // Step 2: deadlines + sample photos on adjustment and return-rebuy cards
  const s2 = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
  attachErrors(s2, 'step2');
  await s2.goto(base + 'index.html?test=1', { waitUntil: 'networkidle' });
  await s2.waitForTimeout(1200);
  const adjText = await s2.locator('#adjTodo').innerText();
  ok(/截止 \d{4}-\d{2}-\d{2}/.test(adjText), '30 天调价卡片显示截止日期: ' + adjText.replace(/\s+/g,' ').slice(0, 220));
  const rebuyText = await s2.locator('#rebuyList').innerText();
  ok(/截止 \d{4}-\d{2}-\d{2}/.test(rebuyText), '31–90 天退货重买卡片显示截止日期: ' + rebuyText.replace(/\s+/g,' ').slice(0, 220));
  ok((await s2.locator('#adjTodo [data-view-photo]').count()) > 0, '30 天调价卡片有查看原票照片按钮');
  ok((await s2.locator('#rebuyList [data-view-photo]').count()) > 0, '31–90 天退货重买卡片有查看原票照片按钮');

  async function openPhoto(sel) {
    await s2.locator(sel).first().click();
    await s2.waitForTimeout(400);
    const visible = await s2.locator('#photoViewerModal').isVisible();
    const nw = await s2.locator('#pvImg').evaluate(img => img.naturalWidth || 0);
    const toast = await s2.locator('body').innerText();
    const missing = toast.includes('此小票未保存原图');
    await s2.locator('#pvClose').click().catch(() => {});
    await s2.waitForTimeout(150);
    return { visible, nw, missing };
  }
  const p1 = await openPhoto('#adjTodo [data-view-photo]');
  ok(p1.visible && p1.nw > 0 && !p1.missing, '30 天卡片原票照片弹窗有图 naturalWidth=' + p1.nw);
  const p2 = await openPhoto('#rebuyList [data-view-photo]');
  ok(p2.visible && p2.nw > 0 && !p2.missing, '31–90 天卡片原票照片弹窗有图 naturalWidth=' + p2.nw);
  await s2.close();

  const adm2 = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN' });
  attachErrors(adm2, 'admin-diaper');
  await adm2.goto(base + 'admin.html?test=1', { waitUntil: 'networkidle' });
  await adm2.click('.navtab[data-tab="catalog"]');
  await adm2.fill('#catSearch', '尿布');
  await adm2.waitForTimeout(300);
  const diaperAdmin = await adm2.locator('#catTbody').innerText();
  ok(diaperAdmin.includes('KS DIAPER') && diaperAdmin.includes('纸尿裤'), '后台总项目表搜「尿布」命中 KS DIAPER S6: ' + diaperAdmin.replace(/\s+/g,' ').slice(0, 180));
  await adm2.close();

  ok(errors.length === 0, '全程零 JS 控制台与页面报错' + (errors.length ? ': ' + errors.join(' | ') : ''));
  console.log('SUMMARY:', pass + '/' + (pass + fail), 'passed,', fail, 'failed');
  if (fail > 0) process.exitCode = 1;
} finally {
  await browser.close();
}
