import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CC = require('../docs/community-core.js');
const RM = require('../docs/receipt-mask.js');

let passed = 0;
function test(name, fn) {
  return Promise.resolve().then(fn).then(() => {
    passed++;
    console.log('PASS', name);
  }).catch(err => {
    console.error('FAIL', name, err && err.message ? err.message : err);
    process.exitCode = 1;
  });
}

// 1. Firestore Rules structural & security assertions
await test('Firestore rules cover nicknames, forum_posts, confirmations, comments and preserve existing collections', () => {
  const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
  assert.ok(rules.includes('match /users/{uid}'), 'preserves users');
  assert.ok(rules.includes('match /receipts/{id}'), 'preserves receipts');
  assert.ok(rules.includes('match /wishlist/{id}'), 'preserves wishlist');
  assert.ok(rules.includes('match /nicknames/{normKey}'), 'has nicknames collection');
  assert.ok(rules.includes('match /forum_posts/{postId}'), 'has forum_posts collection');
  assert.ok(rules.includes('match /confirmations/{confirmUid}'), 'has confirmations subcollection');
  assert.ok(rules.includes('match /comments/{commentId}'), 'has comments subcollection');
  assert.ok(rules.includes('data.norm_key == normKey'), 'enforces global uniqueness via doc ID');
  assert.ok(rules.includes('request.resource.data.uid == request.auth.uid'), 'enforces uid ownership on create');
  assert.ok(rules.includes('resource.data.uid == request.auth.uid'), 'enforces uid ownership on update/delete');
  assert.ok(rules.includes('existsAfter(confirmPath)'), 'prevents confirm_count replay');
  assert.ok(rules.includes("allow read, write: if false;"), 'keeps default deny');
});

await test('Firestore composite indexes define store_id+created_at_ms, dedup_key+created_at_ms, photo_hash+created_at_ms', () => {
  const idx = JSON.parse(fs.readFileSync(path.resolve('firestore.indexes.json'), 'utf8'));
  assert.equal(idx.indexes.length, 3);
  const pairs = idx.indexes.map(x => x.collectionGroup + ':' + x.fields.map(f => f.fieldPath + ':' + f.order).join(','));
  assert.ok(pairs.includes('forum_posts:store_id:ASCENDING,created_at_ms:DESCENDING'));
  assert.ok(pairs.includes('forum_posts:dedup_key:ASCENDING,created_at_ms:DESCENDING'));
  assert.ok(pairs.includes('forum_posts:photo_hash:ASCENDING,created_at_ms:DESCENDING'));
});

// 2. Channels (8 descriptive names, no Costco trademark, 255 enabled)
await test('8 store channels configured with no Costco trademark and 255 enabled for MVP', () => {
  assert.equal(CC.CHANNELS.length, 8);
  for (const ch of CC.CHANNELS) {
    assert.ok(!/costco/i.test(ch.name), 'no Costco trademark in ' + ch.name);
    assert.ok(!/costco/i.test(ch.nameEn), 'no Costco trademark in ' + ch.nameEn);
  }
  assert.equal(CC.getChannel('255').enabled, true);
  assert.equal(CC.CHANNELS.filter(c => c.enabled).length, 1);
  assert.equal(CC.mapStoreCodeToChannel('#255'), '255');
  assert.equal(CC.mapStoreCodeToChannel('552'), '552');
});

// 3. Nickname validation & transactional global uniqueness + rename release
await test('Nickname validation rejects too short, too long, email @, and sensitive words', () => {
  assert.equal(CC.validateNickname('a').ok, false);
  assert.equal(CC.validateNickname('a'.repeat(21)).ok, false);
  assert.equal(CC.validateNickname('amy@gmail.com').ok, false);
  assert.equal(CC.validateNickname('Costco官方').ok, false);
  assert.equal(CC.validateNickname('Admin_255').ok, false);
  assert.equal(CC.validateNickname('傻逼测试').ok, false);
  const ok = CC.validateNickname('  高贵林小美_255  ');
  assert.equal(ok.ok, true);
  assert.equal(ok.displayName, '高贵林小美_255');
  assert.equal(ok.normKey, '高贵林小美_255');
});

await test('Nickname API enforces global uniqueness (case-insensitive) and releases old nickname on rename', async () => {
  const store = CC.createLocalStore();
  const n1 = await store.registerOrUpdateNickname('uid-A', 'Amy_255');
  assert.equal(n1.display_name, 'Amy_255');

  // Another user tries same name with different case -> blocked
  await assert.rejects(
    () => store.registerOrUpdateNickname('uid-B', 'amy_255'),
    err => err.code === 'NICKNAME_TAKEN'
  );

  // User A renames -> releases old nickname
  const n2 = await store.registerOrUpdateNickname('uid-A', '高贵林达人');
  assert.equal(n2.display_name, '高贵林达人');
  const profA = await store.getMyNickname('uid-A');
  assert.equal(profA.display_name, '高贵林达人');

  // Now User B CAN claim the released nickname
  const nB = await store.registerOrUpdateNickname('uid-B', 'amy_255');
  assert.equal(nB.uid, 'uid-B');
});

// 4. GPS near-store check is switched off for posting (Amy 2026-12-25)
await test('GPS_CHECK_ENABLED is false, while distance helpers remain available for later', () => {
  assert.equal(CC.GPS_CHECK_ENABLED, false);
  assert.equal(typeof CC.evaluateGpsProximity, 'function');
  assert.equal(typeof CC.checkStoreGps, 'function');
  assert.equal(CC.GPS_MAX_DISTANCE_M, 500);
});

await test('Posting 论坛实拍 and 调价分享 succeeds without GPS and stores gps_verified false', async () => {
  const store = CC.createLocalStore();
  const snap = await store.createPost('uid-gps-off', {
    nickname: '测试员', store_id: '255', item_code: '111222', item_name: 'NO GPS SNAP',
    original_price: 12, current_price: 9, sale_until: '2026-12-31',
    source: '论坛实拍', photo_data: 'data:image/jpeg;base64,NOGPS1'
  });
  assert.equal(snap.post.source, '论坛实拍');
  assert.equal(snap.post.gps_verified, false);
  assert.equal(snap.post.gps_distance_m, null);

  const share = await store.createPost('uid-gps-off', {
    nickname: '测试员', store_id: '255', item_code: '111333', item_name: 'NO GPS SHARE',
    original_price: 18, current_price: 13, sale_until: '2026-12-31',
    source: '调价分享', photo_data: 'data:image/jpeg;base64,NOGPS2'
  });
  assert.equal(share.post.source, '调价分享');
  assert.equal(share.post.gps_verified, false);
  assert.equal(share.post.gps_distance_m, null);
});

// 5. Dedup, Token decreasing tiers, photo hash dedup, pagination, confirm toggle
await test('Token reward follows 3 / 2 / 1 / 0.1 decreasing schedule and photo hash dedup blocks duplicates', async () => {
  assert.equal(CC.tokenRewardForConfirmRank(1), 3);
  assert.equal(CC.tokenRewardForConfirmRank(2), 2);
  assert.equal(CC.tokenRewardForConfirmRank(3), 1);
  assert.equal(CC.tokenRewardForConfirmRank(4), 0.1);
  assert.equal(CC.tokenRewardForConfirmRank(10), 0.1);

  const store = CC.createLocalStore();
  const r1 = await store.createPost('uid-1', {
    nickname: '测试员', store_id: '255', item_code: '998877', item_name: 'TEST ITEM',
    original_price: 20, current_price: 15, sale_until: '2026-12-31',
    photo_data: 'data:image/jpeg;base64,AAAA1111', gps_verified: true, gps_distance_m: 80
  });
  assert.equal(r1.tokenReward, 3);

  // Same photo_data blocked
  await assert.rejects(
    () => store.createPost('uid-2', {
      nickname: '测试员2', store_id: '255', item_code: '998877', item_name: 'TEST ITEM',
      original_price: 20, current_price: 15, sale_until: '2026-12-31',
      photo_data: 'data:image/jpeg;base64,AAAA1111', gps_verified: true
    }),
    err => err.code === 'DUPLICATE_PHOTO'
  );

  // Different photo for same deal -> 2nd confirmation gets 2 Tokens
  const r2 = await store.createPost('uid-2', {
    nickname: '测试员2', store_id: '255', item_code: '998877', item_name: 'TEST ITEM',
    original_price: 20, current_price: 15, sale_until: '2026-12-31',
    photo_data: 'data:image/jpeg;base64,BBBB2222', gps_verified: true
  });
  assert.equal(r2.tokenReward, 2);
  assert.equal(r2.sameDealCount, 2);

  // Only owner can delete post
  await assert.rejects(
    () => store.deletePost('uid-2', r1.post.id),
    err => err.code === 'PERMISSION_DENIED'
  );
});

// 6. Member number auto-masking logic (text + OCR boxes + fallback header/footer strips)
await test('ReceiptMask detects and redacts Costco member numbers in text and computes mask rects', () => {
  const sampleOcr = 'COSTCO WHOLESALE\nCOQUITLAM #255\nMember 111812345678\n2392786 PIZZA SINGLE 18.99\n0000368416 /2392786 5.00-';
  const masked = RM.maskMemberText(sampleOcr);
  assert.ok(!masked.includes('111812345678'), 'member number redacted');
  assert.ok(masked.includes('2392786'), 'item code preserved');

  const lines = RM.detectMemberLines(sampleOcr);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].lineIndex, 2);

  const boxRects = RM.computeMaskRects(800, 1200, {
    ocrBoxes: [
      { text: 'Member 111812345678', bbox: { x0: 100, y0: 150, x1: 500, y1: 190 } },
      { text: '2392786 PIZZA 18.99', bbox: { x0: 100, y0: 300, x1: 600, y1: 340 } }
    ]
  });
  assert.equal(boxRects.length, 1);
  assert.equal(boxRects[0].reason, 'ocr_box');

  const fallbackRects = RM.computeMaskRects(800, 1200, {});
  assert.equal(fallbackRects.length, 2);
  assert.equal(fallbackRects[0].reason, 'header_member_strip');
});

console.log('SUMMARY: ' + passed + ' unit tests passed.');
