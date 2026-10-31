# 云端总库（Firebase）— 2026-10-30

- 项目：`costco-price-app-amy`（Amy 同一个 Google 账号下的专用项目），Firestore Standard，加拿大 Montreal（northamerica-northeast1），免费额度，未开计费。
- 登录：邮箱 + 密码（Firebase Auth）。
- 决定：手机版「已入库」= 写进这个云端总库。AWS Lightsail 暂缓。本地 Flask+SQLite 保留不动。

## 集合
- `users/{uid}`：预留，个人资料。
- `receipts/{id}`：userId, store_code, purchase_date, invoice_no, subtotal, fees_total, tax, total, item_count, created_at, server_time, fees[], items[]。
  - 商品明细**嵌在 items 数组**里（每件含 item_code, item_name, price, discount, attached_fees[] 环保费/押金）。一张小票总是整张读写，嵌入最省读次数；规则限制最多 300 件。
- `wishlist/{id}`：userId, item_code, item_name, price(数字), source, created_at, is_active。只允许这几个字段。
- deals / alerts 以后再加。

## 规则（firestore.rules）
登录用户只能读写 userId 等于自己的小票和待购；其他一律拒绝。

## 防重
入库前读本人云端小票：发票号相同，或 门店+日期+总计+件数 相同 → 先提醒。

## 代码
- `docs/firebase-app.js`：共用模块（CDN 版 Firebase SDK 10.12.2），登录框 + 小票/待购的增查删。
- home.html / index.html / wishlist.html 用 `import('./firebase-app.js')` 调用。

## 手工一步
Firebase 控制台 → Authentication → 设置(Settings) → 已获授权的网域(Authorized domains) → 添加 `amycai1973mia.github.io`（localhost 默认已有）。
