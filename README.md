# Costco 价格调整 App（2026-12-15 从零重写）

线上：https://amycai1973mia.github.io/costco-price-app/

- 主页只有两个大入口：「待购清单」「已买小票」。
- 每个入口：拍照识别 / 从相册选照片（可多选） → 手工录入（点开才出表单） → 确认页逐条可改 → 「加入 / 确认录入」才入库 → 查询（Excel 式表格，可筛选、点表头排序，每行 − 删除并确认）。
- 待购只有三项：商品代码、商品名称、当前价格。
- 小票：门店、日期；商品下挂折扣（粉色）和环保费/押金（灰蓝）；最后才是件数、小计、税、总计和金额核对。规则见 RECEIPT_FORMAT_RULES.md。
- 数据全部存在手机浏览器本地 IndexedDB `costcoPA2-db`（表 wishlist、receipts）。识别用 Tesseract.js（eng），在浏览器里跑，照片不上传，不用付费 API。
- 首次打开会清掉旧版留在浏览器里的数据（IndexedDB `costco-receipts` 等，见 docs/app.js 的 LEGACY），只删一次。
- 旧版备份：tag `before-rewrite-2026-12-15`、分支 `backup/before-rewrite-2026-12-15`。

代码在 docs/（GitHub Pages 从 main 的 /docs 发布）。
