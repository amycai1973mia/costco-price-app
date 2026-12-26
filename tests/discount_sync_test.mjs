import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { chromium } from '/workspace/costco-price-app-tests/node_modules/playwright/index.mjs';

const REPO = '/workspace/costco-price-app';
let pass = 0, fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) pass++; else fail++; };

// ===== PART 1: sync_discounts.py Unit & Fixture Tests =====
console.log('--- PART 1: sync_discounts.py Unit & Fixture Tests ---');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-sync-test-'));
try {
  const costcoDir = path.join(tmpDir, 'costco');
  const checkDir = path.join(costcoDir, 'check_2026-12-25');
  fs.mkdirSync(checkDir, { recursive: true });

  // Fixture 1: existing discounts.json with dirty date 2126-05-07 and a valid receipt discount
  const existingPath = path.join(tmpDir, 'discounts.json');
  const archivePath = path.join(tmpDir, 'archive.json');
  fs.writeFileSync(existingPath, JSON.stringify({
    version: 'old',
    items: [
      { item_code: '3666000', name: 'Mondetta Active Full Zip', regularPrice: 29.99, salePrice: 23.99, discountAmount: 6, saleFrom: '', saleTo: '2126-05-07', source: 'flyer', status: 'active' },
      { item_code: '999001', name: 'KS Organic Olive Oil', regularPrice: 24.99, salePrice: 19.99, discountAmount: 5, saleFrom: '2026-12-28', saleTo: '2026-12-20', source: 'receipt', status: 'active' },
      { item_code: '999002', name: 'Bad Price Item', regularPrice: 10.00, salePrice: 15.00, discountAmount: 0, saleFrom: '2026-12-20', saleTo: '2026-12-27', source: 'flyer', status: 'active' }
    ]
  }));

  // Fixture 2: Flipp official flyer JSON
  fs.writeFileSync(path.join(checkDir, 'flipp_8291420.json'), JSON.stringify({
    items: [
      { id: 1, name: 'Organika Enhanced Collagen 2 kg', brand: 'Organika', valid_from: '2026-12-21T00:00:00-05:00', valid_to: '2027-01-17T23:59:59-05:00', price: '69.99' }
    ]
  }));

  // Fixture 3: CCW JSON with eco-fee flyer_pricing + weighted meat null price + clearance .97
  fs.writeFileSync(path.join(checkDir, 'ccw_wk52_items.json'), JSON.stringify([
    {
      item_number: 1731876, item_name: 'Sonos Era 100 speaker', price: 453.49,
      sale_starts: '2026-12-04', sale_ends: '2026-12-31',
      flyer_pricing: { amounts_cents: { eco_fee: 350, in_warehouse: 53999, instant_savings: 9000 } }
    },
    {
      item_number: 31097, item_name: 'Kirkland Signature Pork Loin', price: null,
      instant_savings: 5, sale_ends: '2026-12-27', week_post_slug: 'canada_west-2026-week_52-dec21-27'
    },
    {
      item_number: 1800076, item_name: 'Organika Enhanced Collagen 2 kg', price: 69.99,
      instant_savings: 20, sale_starts: null, sale_ends: '2027-01-17', week_post_slug: 'canada_west-2026-week_52-dec21-27'
    },
    {
      item_number: 777001, item_name: 'Huggies Little Movers Diapers', price: 39.97,
      clearance: true, prev_price: 54.99, sale_starts: null, sale_ends: null, date_created: '2026-12-22', week_post_slug: 'canada_west-2026-week_52-dec21-27'
    }
  ]));

  // Fixture 4: CocoWest alt text (duplicate 1800076 + unique 1897722)
  fs.writeFileSync(path.join(checkDir, 'coco_wk2127_alts.txt'), [
    '1800076 ORGANIKA ENHANCED COLLAGEN 2 KG ($20.00 INSTANT SAVINGS EXPIRES ON 2027-01-17) $69.99',
    "1897722 O'KEEFFE'S WORKING HANDS COMBO ($6.00 INSTANT SAVINGS EXPIRES ON 2027-01-17) $23.99"
  ].join('\n'));

  const out1 = JSON.parse(execFileSync('python3', [
    path.join(REPO, 'scripts/sync_discounts.py'),
    '--costco-dir', costcoDir,
    '--discounts-json', existingPath,
    '--archive-json', archivePath,
    '--as-of', '2026-12-25',
    '--json-report'
  ], { encoding: 'utf8' }));

  const synced = JSON.parse(fs.readFileSync(existingPath, 'utf8'));
  const archived = JSON.parse(fs.readFileSync(archivePath, 'utf8'));

  ok(out1.dirty_dates.some(d => d.raw === '2126-05-07' && d.fixed === '2026-05-07'), '脏日期 2126-05-07 被识别并修正为 2026-05-07');
  ok(archived.items.some(a => a.item_code === '3666000' && a.saleTo === '2026-05-07'), '修正后超 30 天过期的 3666000 自动归档到 archive.json');
  ok(!synced.items.some(x => x.item_code === '3666000'), '归档条目不再留在主 discounts.json');
  ok(!synced.items.some(x => x.item_code === '999002'), 'salePrice > regularPrice 异常价格条目被过滤');
  ok(!synced.items.some(x => x.item_code === '31097'), '无单价的称重肉类条目被过滤');

  const ks = synced.items.find(x => x.item_code === '999001');
  ok(ks && ks.brand === 'Kirkland Signature' && ks.saleFrom === '2026-12-20' && ks.saleTo === '2026-12-20', 'KS 规范化为 Kirkland Signature 且 saleFrom>saleTo 已修正');

  const sonos = synced.items.find(x => x.item_code === '1731876');
  ok(sonos && sonos.brand === 'Sonos' && sonos.salePrice === 449.99 && sonos.regularPrice === 539.99 && sonos.saleFrom === '2026-12-04', 'BC eco-fee 剥离后折后价准确匹配小票价 $449.99');

  const orgs = synced.items.filter(x => x.item_code === '1800076');
  ok(orgs.length === 1 && orgs[0].source === 'flyer' && orgs[0].brand === 'Organika' && orgs[0].saleFrom === '2026-12-21' && orgs[0].saleTo === '2027-01-17', '多源重复货号 1800076 去重并由 Flipp 补齐官方起止日期与品牌');

  const hug = synced.items.find(x => x.item_code === '777001');
  ok(hug && hug.brand === 'Huggies' && hug.salePrice === 39.97 && hug.saleFrom === '2026-12-21' && hug.saleTo === '2026-12-27', '.97 清仓商品保留并从周次 slug 补齐区间');

  const okf = synced.items.find(x => x.item_code === '1897722');
  ok(okf && okf.brand === "O'Keeffe's" && okf.source === 'cocowest' && okf.regularPrice === 29.99, 'CocoWest 独家商品解析准确');

  // Idempotency test
  const out2 = JSON.parse(execFileSync('python3', [
    path.join(REPO, 'scripts/sync_discounts.py'),
    '--costco-dir', costcoDir,
    '--discounts-json', existingPath,
    '--archive-json', archivePath,
    '--as-of', '2026-12-25',
    '--json-report'
  ], { encoding: 'utf8' }));
  ok(out2.changed === false, '二次运行幂等检测 changed=false');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// Validate real docs/discounts.json
const realDisc = JSON.parse(fs.readFileSync(path.join(REPO, 'docs/discounts.json'), 'utf8'));
ok(realDisc.count > 1000 && realDisc.items.length === realDisc.count, '线上待发布 docs/discounts.json 含 ' + realDisc.count + ' 条记录');
const realBadDates = realDisc.items.filter(x => (x.saleTo && (x.saleTo > '2028-01-01' || x.saleTo < '2025-01-01')) || (x.saleFrom && x.saleTo && x.saleFrom > x.saleTo));
ok(realBadDates.length === 0, 'docs/discounts.json 零异常日期脏数据');
const realBadPrices = realDisc.items.filter(x => x.salePrice > x.regularPrice + 0.005 || x.salePrice <= 0);
ok(realBadPrices.length === 0, 'docs/discounts.json 零异常价格数据');
const sfRate = realDisc.items.filter(x => x.saleFrom).length / realDisc.items.length;
const brRate = realDisc.items.filter(x => x.brand).length / realDisc.items.length;
ok(sfRate >= 0.90, 'docs/discounts.json saleFrom 完整率 ' + (sfRate * 100).toFixed(1) + '% >= 90%');
ok(brRate >= 0.95, 'docs/discounts.json brand 覆盖率 ' + (brRate * 100).toFixed(1) + '% >= 95%');

// ===== PART 2 & 3: Browser 30-day Window Overlap & Playwright E2E =====
console.log('--- PART 2 & 3: 30-day Window Overlap & Playwright E2E ---');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(REPO, 'docs', urlPath === '/' ? 'index.html' : urlPath);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) { res.writeHead(404); res.end('Not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port + '/';

const browser = await chromium.launch({ headless: true });
const errors = [];
function attachErrors(p, tag) {
  p.on('pageerror', e => errors.push(tag + ' pageerror: ' + e.message));
  p.on('console', m => {
    if (m.type() === 'error' && !m.text().includes('firestore') && !m.text().includes('googleapis') && !m.text().includes('gstatic')) {
      errors.push(tag + ' console.error: ' + m.text());
    }
  });
}

try {
  // 2. Unit test 30-day overlap & matchReceiptAdjustments inside real browser context
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  attachErrors(page, 'index');
  await page.goto(base + 'index.html?test=1', { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);

  const overlapTests = await page.evaluate(() => {
    const D = window.MiniCostV2.discounts;
    const buy = '2026-12-01'; // 30-day window: 2026-12-01 .. 2026-12-31
    return {
      day0End: D.discountOverlapsWindow('2026-11-25', '2026-12-01', buy, 30, '2026-12-25'),        // true (day 0 boundary)
      expiredBefore: D.discountOverlapsWindow('2026-11-20', '2026-11-30', buy, 30, '2026-12-25'),  // false (ended before buy)
      day30Start: D.discountOverlapsWindow('2026-12-31', '2027-01-05', buy, 30, '2026-12-25'),     // true (day 30 boundary)
      day31Start: D.discountOverlapsWindow('2027-01-01', '2027-01-07', buy, 30, '2026-12-25'),     // false (day 31 outside)
      afterBuyInside: D.discountOverlapsWindow('2026-12-15', '2026-12-20', buy, 30, '2026-12-25'), // true (inside window)
      reversedBad: D.discountOverlapsWindow('2026-12-25', '2026-12-10', buy, 30, '2026-12-25'),    // false (invalid range)
      matchRes: D.matchReceiptAdjustments(
        [
          {
            id: 'r1', purchase_date: '2026-12-10', store_code: '255',
            items: [
              { item_code: '1800076', item_name: 'ORGANIKA COLLAGEN', price: 89.99, discount: 0 },
              { item_code: '1897722', item_name: "O'KEEFFE HANDS", price: 23.99, discount: 0 }, // paid == salePrice -> no match
              { item_code: '9999999', item_name: 'Organika Enhanced Collagen 2 kg', price: 89.99, discount: 0 } // different code -> no match
            ]
          }
        ],
        {
          items: [
            { item_code: '1800076', brand: 'Organika', name: 'Organika Enhanced Collagen', regularPrice: 89.99, salePrice: 69.99, saleFrom: '2026-12-21', saleTo: '2027-01-17', source: 'flyer', status: 'active' },
            { item_code: '1897722', brand: "O'Keeffe's", name: "O'Keeffe's Working Hands", regularPrice: 29.99, salePrice: 23.99, saleFrom: '2026-12-21', saleTo: '2027-01-17', source: 'cocowest', status: 'active' }
          ]
        },
        '2026-12-25'
      )
    };
  });

  ok(overlapTests.day0End === true, '30天边界：第 0 天截止（买当天结束）-> 命中');
  ok(overlapTests.expiredBefore === false, '30天边界：买前已过期 -> 不命中');
  ok(overlapTests.day30Start === true, '30天边界：第 30 天开始打折 -> 命中');
  ok(overlapTests.day31Start === false, '30天边界：第 31 天开始打折 -> 不命中');
  ok(overlapTests.afterBuyInside === true, '30天边界：买后窗口内打折 -> 命中');
  ok(overlapTests.reversedBad === false, '30天边界：倒挂区间 -> 不命中');
  ok(
    overlapTests.matchRes.length === 1 &&
    overlapTests.matchRes[0].item_code === '1800076' &&
    overlapTests.matchRes[0].brand === 'Organika' &&
    overlapTests.matchRes[0].refund === 20 &&
    overlapTests.matchRes[0].sale_from === '2026-12-21' &&
    overlapTests.matchRes[0].sale_to === '2027-01-17',
    'matchReceiptAdjustments 货号精准匹配、排除同价/不同货号，返回品牌与折扣起止区间'
  );

  // 3. E2E index.html: verify synced discounts.json loaded, brand & saleFrom~saleTo shown
  const homeCheck = await page.evaluate(async () => {
    const snap = await window.MiniCostV2.discounts.loadSnapshot();
    const firstWithBoth = (snap.items || []).find(x => x.brand && x.saleFrom && x.saleTo);
    return {
      count: snap.count,
      sample: firstWithBoth ? { code: firstWithBoth.item_code, brand: firstWithBoth.brand, saleFrom: firstWithBoth.saleFrom, saleTo: firstWithBoth.saleTo } : null,
      todoHtml: document.getElementById('adjTodo')?.innerText || '',
      wishHtml: document.getElementById('wishDealsList')?.innerText || ''
    };
  });
  ok(homeCheck.count > 1000 && homeCheck.sample !== null, 'index.html 成功加载新版 discounts.json（含 brand + saleFrom~saleTo）');

  // 4. E2E admin.html?test=1: Brand column, Sale Period column, search by brand, modal edit, export preserves new fields
  const admPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  attachErrors(admPage, 'admin');
  await admPage.goto(base + 'admin.html?test=1', { waitUntil: 'networkidle' });
  await admPage.waitForTimeout(400);
  await admPage.click('.navtab[data-tab="discounts"]');
  await admPage.waitForTimeout(300);

  const theadTxt = await admPage.locator('#view-discounts thead').innerText();
  ok(theadTxt.includes('品牌') && theadTxt.includes('折扣区间'), 'admin.html 表头展示「品牌」和「折扣区间」列');

  await admPage.fill('#discSearch', 'Organika');
  await admPage.waitForTimeout(250);
  const orgRowTxt = await admPage.locator('#discTbody').innerText();
  ok(orgRowTxt.includes('Organika') && orgRowTxt.includes('~'), 'admin.html 支持按品牌搜索并展示 saleFrom ~ saleTo 区间');

  // Edit modal preserves brand and saleFrom
  await admPage.locator('[data-disc-edit]').first().click();
  await admPage.waitForTimeout(200);
  const hasBrandInput = await admPage.locator('#modalForm input[name="brand"]').count();
  const hasFromInput = await admPage.locator('#modalForm input[name="saleFrom"]').count();
  ok(hasBrandInput === 1 && hasFromInput === 1, 'admin.html 编辑弹窗含 brand 与 saleFrom 输入框');
  await admPage.click('#modalCancel');

  // Export discounts.json preserves brand & saleFrom
  await admPage.click('#exportDiscBtn');
  await admPage.waitForTimeout(250);
  const exported = await admPage.evaluate(() => window.__lastExportedDiscounts);
  const expSample = exported && exported.items && exported.items.find(x => x.brand && x.saleFrom && x.saleTo);
  ok(Boolean(exported && exported.count > 1000 && expSample), 'admin.html 导出 discounts.json 完整保留 brand 与 saleFrom~saleTo 字段');

  ok(errors.length === 0, '全程零 JS 报错' + (errors.length ? ': ' + errors.join(' | ') : ''));
} finally {
  await browser.close();
  server.close();
}

console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
