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
  ok(statsTxt.includes('1 张'), '测试模式自动内置 1 张本机 IndexedDB 示例原票照片: ' + statsTxt);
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
  ok(cleanResult.before.count === 2 && cleanResult.deleted === 1 && cleanResult.after.count === 1, '超 90 天旧照片一键清理只删旧图、保留近图');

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

  ok(errors.length === 0, '全程零 JS 控制台与页面报错' + (errors.length ? ': ' + errors.join(' | ') : ''));
  console.log('SUMMARY:', pass + '/' + (pass + fail), 'passed,', fail, 'failed');
  if (fail > 0) process.exitCode = 1;
} finally {
  await browser.close();
}
