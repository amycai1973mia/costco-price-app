// Mini Cost v3 Community Core: channels, nickname validation, GPS near-store verification,
// anti-spam dedup/token tiers, relative time, adjustment status & local test-mode store.
(function (root) {
  'use strict';

  // 2026-12-25 Amy 确认：发帖暂不做 GPS 近店校验和 500 米阈值。工具函数保留，以后要重新启用时把这里改成 true。
  const GPS_CHECK_ENABLED = false;
  const GPS_MAX_DISTANCE_M = 500;

  // 8 Greater Vancouver warehouse channels (descriptive names without Costco trademark)
  const CHANNELS = [
    { id: '255', code: '255', name: '255 高贵林 Ottawa 街', nameEn: '255 Coquitlam Ottawa St', shortName: '255 高贵林', shortNameEn: '255 Coquitlam', lat: 49.2577, lng: -122.7495, enabled: true },
    { id: '552', code: '552', name: '552 温哥华 Expo', nameEn: '552 Vancouver Expo', shortName: '552 温哥华', shortNameEn: '552 Vancouver', lat: 49.2785, lng: -123.1095, enabled: false },
    { id: 'bridgeport', code: 'bridgeport', name: 'Bridgeport 列治文', nameEn: 'Bridgeport Richmond', shortName: '列治文', shortNameEn: 'Richmond', lat: 49.1931, lng: -123.1286, enabled: false },
    { id: '548', code: '548', name: '548 本拿比 Still Creek', nameEn: '548 Burnaby Still Creek', shortName: '548 本拿比', shortNameEn: '548 Burnaby', lat: 49.2591, lng: -123.0056, enabled: false },
    { id: 'brighton', code: 'brighton', name: 'Brighton 本拿比', nameEn: 'Brighton Burnaby', shortName: 'Brighton', shortNameEn: 'Brighton', lat: 49.2557, lng: -122.9154, enabled: false },
    { id: 'surrey', code: 'surrey', name: '素里 King George', nameEn: 'Surrey King George', shortName: '素里', shortNameEn: 'Surrey', lat: 49.1376, lng: -122.8453, enabled: false },
    { id: 'langley', code: 'langley', name: '兰里 64 大道', nameEn: 'Langley 64 Ave', shortName: '兰里', shortNameEn: 'Langley', lat: 49.1186, lng: -122.6584, enabled: false },
    { id: 'newwest', code: 'newwest', name: '新西敏 Business Centre', nameEn: 'New West Business Centre', shortName: '新西敏', shortNameEn: 'New West', lat: 49.1904, lng: -122.9482, enabled: false }
  ];

  const CHANNEL_MAP = Object.fromEntries(CHANNELS.map(c => [c.id, c]));

  function getChannel(id) {
    return CHANNEL_MAP[String(id || '').trim().toLowerCase()] || null;
  }

  function mapStoreCodeToChannel(storeCode) {
    const raw = String(storeCode || '').trim().toLowerCase().replace(/^#/, '');
    if (CHANNEL_MAP[raw]) return raw;
    if (/255|coquitlam|高贵林|ottawa/.test(raw)) return '255';
    if (/552|vancouver|温哥华|expo/.test(raw)) return '552';
    if (/bridgeport|richmond|列治文|549/.test(raw)) return 'bridgeport';
    if (/548|stills*creek/.test(raw)) return '548';
    if (/brighton|259/.test(raw)) return 'brighton';
    if (/surrey|素里|kings*george/.test(raw)) return 'surrey';
    if (/langley|兰里/.test(raw)) return 'langley';
    if (/news*west|新西敏|business/.test(raw)) return 'newwest';
    return '255';
  }

  // ---- Nickname validation & sensitive word filter ----
  const SENSITIVE_WORDS = [
    'admin', 'administrator', 'official', 'system', 'moderator', 'support', 'costco', 'minicost',
    '官方', '管理员', '客服', '系统', '版主', '运营',
    'fuck', 'shit', 'bitch', 'asshole', 'cunt', 'porn', 'nazi', 'scam',
    '傻逼', '操你', '妈的', '色情', '赌博', '诈骗', '代购广告', '加微信', '微信号'
  ];

  function normalizeNickname(raw) {
    return String(raw || '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function validateNickname(raw) {
    const displayName = String(raw || '').trim().replace(/\s+/g, ' ');
    if (displayName.length < 2) {
      return { ok: false, code: 'TOO_SHORT', error: '昵称至少需要 2 个字' };
    }
    if (displayName.length > 20) {
      return { ok: false, code: 'TOO_LONG', error: '昵称最多 20 个字' };
    }
    if (displayName.includes('@')) {
      return { ok: false, code: 'EMAIL_FORBIDDEN', error: '为保护隐私，昵称不能包含 @ 或邮箱' };
    }
    if (!/^[\p{L}\p{N}_\- ]+$/u.test(displayName)) {
      return { ok: false, code: 'INVALID_CHARS', error: '昵称只能包含中英文、数字、空格、下划线或短横线' };
    }
    const normKey = normalizeNickname(displayName);
    const compact = normKey.replace(/[\s_\-]+/g, '');
    for (const w of SENSITIVE_WORDS) {
      const cw = w.replace(/[\s_\-]+/g, '');
      if (normKey.includes(w) || compact.includes(cw)) {
        return { ok: false, code: 'SENSITIVE_WORD', error: '昵称包含敏感词或保留词，请换一个' };
      }
    }
    return { ok: true, displayName, normKey };
  }

  // ---- GPS Near-Store Anti-Spam Verification ----
  function toRad(deg) { return (deg * Math.PI) / 180; }

  function haversineMeters(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 +
              Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  }

  function formatDistance(meters) {
    if (meters == null || isNaN(meters)) return '未知';
    if (meters < 1000) return Math.round(meters) + ' 米';
    return (meters / 1000).toFixed(1) + ' 公里';
  }

  function evaluateGpsProximity(storeId, coords, options) {
    const maxDistanceMeters = (options && options.maxDistanceMeters) || GPS_MAX_DISTANCE_M;
    const ch = getChannel(storeId);
    if (!ch) {
      return { ok: false, verified: false, status: 'unknown_store', distanceMeters: null, maxDistanceMeters, message: '未知门店频道' };
    }
    if (!coords || typeof coords.latitude !== 'number' || typeof coords.longitude !== 'number' ||
        isNaN(coords.latitude) || isNaN(coords.longitude)) {
      return { ok: false, verified: false, status: 'no_coords', distanceMeters: null, maxDistanceMeters, message: '未获取到有效定位坐标' };
    }
    const distanceMeters = haversineMeters(coords.latitude, coords.longitude, ch.lat, ch.lng);
    const verified = distanceMeters <= maxDistanceMeters;
    return {
      ok: verified,
      verified,
      status: verified ? 'verified' : 'too_far',
      distanceMeters,
      maxDistanceMeters,
      storeId: ch.id,
      storeName: ch.shortName,
      message: verified
        ? '已通过近店校验（距 ' + ch.shortName + ' 约 ' + formatDistance(distanceMeters) + '）'
        : '距 ' + ch.shortName + ' 约 ' + formatDistance(distanceMeters) + '，超出 ' + maxDistanceMeters + ' 米近店范围'
    };
  }

  function checkStoreGps(storeId, options) {
    const opts = options || {};
    const geo = opts.geolocation || (typeof navigator !== 'undefined' && navigator.geolocation);
    if (!geo || typeof geo.getCurrentPosition !== 'function') {
      return Promise.resolve({
        ok: false, verified: false, status: 'unsupported', distanceMeters: null,
        maxDistanceMeters: opts.maxDistanceMeters || GPS_MAX_DISTANCE_M,
        message: '当前浏览器不支持定位功能'
      });
    }
    return new Promise(resolve => {
      geo.getCurrentPosition(
        pos => {
          const res = evaluateGpsProximity(storeId, pos && pos.coords, opts);
          res.accuracy = pos && pos.coords ? pos.coords.accuracy : null;
          resolve(res);
        },
        err => {
          const code = err && err.code;
          let status = 'error';
          let message = '定位失败，请稍后重试';
          if (code === 1) { status = 'permission_denied'; message = '定位权限被拒绝，请在浏览器设置中允许定位后重试'; }
          else if (code === 2) { status = 'position_unavailable'; message = '暂时无法获取当前位置，请移步开阔处重试'; }
          else if (code === 3) { status = 'timeout'; message = '定位超时，请检查网络或 GPS 信号后重试'; }
          resolve({
            ok: false, verified: false, status, distanceMeters: null,
            maxDistanceMeters: opts.maxDistanceMeters || GPS_MAX_DISTANCE_M,
            message
          });
        },
        { enableHighAccuracy: true, timeout: opts.timeoutMs || 8000, maximumAge: 60000 }
      );
    });
  }

  // ---- Dedup, Anti-spam 3-tuple, Token Tiers & Hashing ----
  function buildDedupKey(storeId, itemCode, saleUntil) {
    const s = String(storeId || '255').trim().toLowerCase();
    const c = String(itemCode || '').trim().replace(/^#/, '').toLowerCase();
    const u = String(saleUntil || '').trim().replace(/\//g, '-') || 'none';
    return s + '__' + c + '__' + u;
  }

  function validateThreeTuple(post) {
    if (!post || !getChannel(post.store_id)) {
      return { ok: false, error: '请选择有效的门店频道' };
    }
    const code = String(post.item_code || '').trim();
    if (!code || !/^[A-Za-z0-9\-]{1,20}$/.test(code)) {
      return { ok: false, error: '请填写有效的商品货号（1–20 位数字/字母）' };
    }
    const name = String(post.item_name || '').trim();
    if (!name || name.length > 120) {
      return { ok: false, error: '请填写商品名称（1–120 字）' };
    }
    const orig = Number(post.original_price);
    const curr = Number(post.current_price);
    if (isNaN(orig) || orig < 0 || orig > 99999) {
      return { ok: false, error: '原价格式无效' };
    }
    if (isNaN(curr) || curr < 0 || curr > 99999) {
      return { ok: false, error: '现价格式无效' };
    }
    return { ok: true };
  }

  // Token decreasing rule: 1st=3, 2nd=2, 3rd=1, 4th+=0.1
  function tokenRewardForConfirmRank(rank) {
    const r = Number(rank) || 1;
    if (r <= 1) return 3;
    if (r === 2) return 2;
    if (r === 3) return 1;
    return 0.1;
  }

  async function sha256Hex(str) {
    const input = String(str || '');
    if (!input) return '';
    try {
      if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
        return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (_) {}
    // Deterministic fallback hash
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < input.length; i++) {
      const ch = input.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }

  function formatRelativeTime(ms, nowMs, isEn) {
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const diffSec = Math.max(0, Math.floor((now - Number(ms || now)) / 1000));
    if (diffSec < 60) return isEn ? 'Just now' : '刚刚';
    const min = Math.floor(diffSec / 60);
    if (min < 60) return isEn ? (min + 'm ago') : (min + ' 分钟前');
    const hr = Math.floor(min / 60);
    if (hr < 24) return isEn ? (hr + 'h ago') : (hr + ' 小时前');
    const day = Math.floor(hr / 24);
    if (day < 30) return isEn ? (day + 'd ago') : (day + ' 天前');
    const mo = Math.floor(day / 30);
    return isEn ? (mo + 'mo ago') : (mo + ' 个月前');
  }

  // ---- Receipt Item Price-Adjustment Status & Forum Draft Handoff ----
  const ADJUST_STATUS_KEY = 'mini_cost_v3_adjust_status';
  const FORUM_DRAFT_KEY = 'mini_cost_v3_forum_draft';

  function _readJson(key, fallback) {
    try {
      if (typeof localStorage === 'undefined') return fallback;
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) { return fallback; }
  }
  function _writeJson(key, val) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(val));
    } catch (_) {}
  }

  function adjustItemKey(storeCode, purchaseDate, itemCode, rowIdx) {
    return [String(storeCode || '255').trim(), String(purchaseDate || '').trim(), String(itemCode || '').trim(), String(rowIdx ?? '')].join('|');
  }

  function getAdjustStatusMap() { return _readJson(ADJUST_STATUS_KEY, {}); }
  function getAdjustStatus(key) {
    const m = getAdjustStatusMap();
    return m[key] || 'unconfirmed';
  }
  function setAdjustStatus(key, status) {
    const allowed = ['unconfirmed', 'confirmed', 'shared'];
    const next = allowed.includes(status) ? status : 'unconfirmed';
    const m = getAdjustStatusMap();
    m[key] = next;
    _writeJson(ADJUST_STATUS_KEY, m);
    return next;
  }

  function saveForumDraft(draft) { _writeJson(FORUM_DRAFT_KEY, draft); }
  function loadForumDraft() { return _readJson(FORUM_DRAFT_KEY, null); }
  function clearForumDraft() {
    try { if (typeof localStorage !== 'undefined') localStorage.removeItem(FORUM_DRAFT_KEY); } catch (_) {}
  }

  // ---- Sample SVG Photo Generator for Test Mode ----
  function makeSamplePhotoSvg(title, price, orig, color) {
    const bg = color || '#0f4c81';
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">'
      + '<rect width="600" height="600" fill="' + bg + '"/>'
      + '<rect x="36" y="36" width="528" height="528" rx="24" fill="#ffffff" fill-opacity="0.95"/>'
      + '<rect x="64" y="68" width="210" height="44" rx="10" fill="#d6336c"/>'
      + '<text x="169" y="98" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="700" fill="#ffffff">255 高贵林实拍</text>'
      + '<text x="64" y="190" font-family="sans-serif" font-size="34" font-weight="700" fill="#1b1f23">' + String(title).replace(/[<>&]/g, '') + '</text>'
      + '<text x="64" y="310" font-family="sans-serif" font-size="78" font-weight="800" fill="#d6336c">$' + Number(price).toFixed(2) + '</text>'
      + '<text x="64" y="375" font-family="sans-serif" font-size="30" fill="#5b6570">原价 $' + Number(orig).toFixed(2) + '</text>'
      + '<rect x="64" y="450" width="472" height="58" rx="12" fill="#1e293b"/>'
      + '<text x="300" y="487" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="700" fill="#f8fafc">🔒 会员号已自动打码</text>'
      + '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  // ---- Local / Test-Mode Community Store (same contract as Firestore Cloud.community) ----
  function createLocalStore(storageObj) {
    const mem = {};
    const store = storageObj || (typeof localStorage !== 'undefined' ? localStorage : {
      getItem: k => (k in mem ? mem[k] : null),
      setItem: (k, v) => { mem[k] = String(v); },
      removeItem: k => { delete mem[k]; }
    });
    const K_NICK = 'mini_cost_v3_nicknames';
    const K_PROF = 'mini_cost_v3_profiles';
    const K_POST = 'mini_cost_v3_posts';
    const K_CONF = 'mini_cost_v3_confirmations';
    const K_COMM = 'mini_cost_v3_comments';
    const K_SEED = 'mini_cost_v3_seeded_v1';

    const read = (k, def) => { try { const v = store.getItem(k); return v ? JSON.parse(v) : def; } catch (_) { return def; } };
    const write = (k, v) => { store.setItem(k, JSON.stringify(v)); };

    function ensureSeeded() {
      if (store.getItem(K_SEED)) return;
      const now = Date.now();
      const samples = [
        { id: 'seed-255-1', uid: 'u-demo-1', nickname: '高贵林小美', store_id: '255', item_code: '2392786', item_name: 'KIRKLAND 芝士披萨 4连装', original_price: 18.99, current_price: 13.99, discount_amount: 5.00, saved_amount: 5.00, sale_until: '2026-12-31', source: '论坛实拍', confirm_count: 7, token_reward: 3, gps_verified: true, gps_distance_m: 120, masked_member_no: true, note: '冷冻区第 3 排货很足', created_at_ms: now - 35 * 60 * 1000, color: '#0f4c81' },
        { id: 'seed-255-2', uid: 'u-demo-2', nickname: '渥太华街老王', store_id: '255', item_code: '1920495', item_name: 'KS 纸尿裤 S6 168片', original_price: 54.99, current_price: 46.99, discount_amount: 8.00, saved_amount: 8.00, sale_until: '2026-12-29', source: '调价分享', confirm_count: 5, token_reward: 3, gps_verified: true, gps_distance_m: 210, masked_member_no: true, note: '刚在服务台退了 $8 差价，秒到账', created_at_ms: now - 2 * 3600 * 1000, color: '#0a7a42' },
        { id: 'seed-255-3', uid: 'u-demo-3', nickname: '三联市奶爸', store_id: '255', item_code: '15071', item_name: 'KS 有机咖啡豆 1.13kg', original_price: 34.99, current_price: 29.99, discount_amount: 5.00, saved_amount: 5.00, sale_until: '2027-01-03', source: '论坛实拍', confirm_count: 4, token_reward: 3, gps_verified: true, gps_distance_m: 85, masked_member_no: true, note: '入口右侧堆头，日期新鲜', created_at_ms: now - 4 * 3600 * 1000, color: '#6b3e26' },
        { id: 'seed-255-4', uid: 'u-demo-4', nickname: '本拿比跨区逛', store_id: '255', item_code: '695035', item_name: '有机全脂牛奶 4L', original_price: 11.49, current_price: 9.69, discount_amount: 1.80, saved_amount: 1.80, sale_until: '2026-12-28', source: '论坛实拍', confirm_count: 3, token_reward: 3, gps_verified: true, gps_distance_m: 190, masked_member_no: true, note: '冷库里保质期到 1 月 12 日', created_at_ms: now - 7 * 3600 * 1000, color: '#2b6cb0' },
        { id: 'seed-255-5', uid: 'u-demo-5', nickname: '省钱阿芳', store_id: '255', item_code: '1088421', item_name: '费列罗巧克力 48粒装', original_price: 21.99, current_price: 16.99, discount_amount: 5.00, saved_amount: 5.00, sale_until: '2026-12-31', source: '调价分享', confirm_count: 9, token_reward: 3, gps_verified: false, gps_distance_m: null, masked_member_no: true, note: '两周前原价买的，今天拿着小票调价成功', created_at_ms: now - 14 * 3600 * 1000, color: '#8a5a18' },
        { id: 'seed-255-6', uid: 'u-demo-6', nickname: '高贵林常客', store_id: '255', item_code: '1422901', item_name: 'TIDE 洗衣液 5.02L', original_price: 28.99, current_price: 22.99, discount_amount: 6.00, saved_amount: 6.00, sale_until: '2027-01-05', source: '论坛实拍', confirm_count: 2, token_reward: 3, gps_verified: true, gps_distance_m: 150, masked_member_no: true, note: '限购 2 桶', created_at_ms: now - 22 * 3600 * 1000, color: '#c05621' },
        { id: 'seed-255-7', uid: 'u-demo-1', nickname: '高贵林小美', store_id: '255', item_code: '332018', item_name: '特级初榨橄榄油 2L', original_price: 29.99, current_price: 24.49, discount_amount: 5.50, saved_amount: 5.50, sale_until: '2027-01-02', source: '论坛实拍', confirm_count: 6, token_reward: 3, gps_verified: true, gps_distance_m: 140, masked_member_no: true, note: '尾数 .97 清仓好价', created_at_ms: now - 36 * 3600 * 1000, color: '#2f855a' },
        { id: 'seed-255-8', uid: 'u-demo-2', nickname: '渥太华街老王', store_id: '255', item_code: '551920', item_name: 'Bounty 厨房纸 12卷', original_price: 31.99, current_price: 25.99, discount_amount: 6.00, saved_amount: 6.00, sale_until: '2026-12-30', source: '调价分享', confirm_count: 4, token_reward: 3, gps_verified: true, gps_distance_m: 260, masked_member_no: true, note: '带小票退了 $6', created_at_ms: now - 52 * 3600 * 1000, color: '#4c51bf' }
      ].map(s => ({
        ...s,
        dedup_key: buildDedupKey(s.store_id, s.item_code, s.sale_until),
        photo_data: makeSamplePhotoSvg(s.item_name, s.current_price, s.original_price, s.color),
        photo_hash: 'seed-hash-' + s.id,
        created_at: new Date(s.created_at_ms).toISOString(),
        updated_at: new Date(s.created_at_ms).toISOString()
      }));
      write(K_POST, samples);
      write(K_COMM, {
        'seed-255-1': [
          { id: 'c-1', uid: 'u-demo-2', nickname: '渥太华街老王', text: '谢谢分享！刚去买到两盒。', created_at_ms: now - 15 * 60 * 1000, created_at: new Date(now - 15 * 60 * 1000).toISOString() }
        ]
      });
      store.setItem(K_SEED, '1');
    }

    return {
      ensureSeeded,
      async getMyNickname(uid) {
        const profs = read(K_PROF, {});
        const p = profs[uid];
        return p ? { display_name: p.nickname, norm_key: p.nickname_norm, updated_at: p.nickname_updated_at } : null;
      },
      async registerOrUpdateNickname(uid, rawName) {
        if (!uid) throw new Error('请先登录');
        const v = validateNickname(rawName);
        if (!v.ok) { const e = new Error(v.error); e.code = v.code; throw e; }
        const nicks = read(K_NICK, {});
        const profs = read(K_PROF, {});
        const existing = nicks[v.normKey];
        if (existing && existing.uid !== uid) {
          const e = new Error('这个昵称已经被别人用啦，请换一个');
          e.code = 'NICKNAME_TAKEN';
          throw e;
        }
        const nowIso = new Date().toISOString();
        const prev = profs[uid];
        if (prev && prev.nickname_norm && prev.nickname_norm !== v.normKey) {
          if (nicks[prev.nickname_norm] && nicks[prev.nickname_norm].uid === uid) {
            delete nicks[prev.nickname_norm];
          }
        }
        nicks[v.normKey] = {
          uid,
          display_name: v.displayName,
          norm_key: v.normKey,
          created_at: (existing && existing.created_at) || nowIso,
          updated_at: nowIso
        };
        profs[uid] = { nickname: v.displayName, nickname_norm: v.normKey, nickname_updated_at: nowIso };
        write(K_NICK, nicks);
        write(K_PROF, profs);
        return nicks[v.normKey];
      },
      async listPostsPage({ storeId = '255', pageSize = 6, cursor = null } = {}) {
        ensureSeeded();
        const all = read(K_POST, [])
          .filter(p => p.store_id === storeId)
          .sort((a, b) => (b.created_at_ms || 0) - (a.created_at_ms || 0));
        let startIdx = 0;
        if (cursor && typeof cursor.created_at_ms === 'number') {
          startIdx = all.findIndex(p => p.created_at_ms < cursor.created_at_ms || (p.created_at_ms === cursor.created_at_ms && p.id !== cursor.id));
          if (startIdx < 0) startIdx = all.length;
        }
        const items = all.slice(startIdx, startIdx + pageSize);
        const hasMore = startIdx + items.length < all.length;
        const nextCursor = items.length ? { id: items[items.length - 1].id, created_at_ms: items[items.length - 1].created_at_ms } : null;
        return { items, hasMore, nextCursor, total: all.length };
      },
      async createPost(uid, input) {
        if (!uid) throw new Error('请先登录');
        ensureSeeded();
        const tupleCheck = validateThreeTuple(input);
        if (!tupleCheck.ok) { const e = new Error(tupleCheck.error); e.code = 'INVALID_TUPLE'; throw e; }
        const posts = read(K_POST, []);
        const photoHash = input.photo_hash || (input.photo_data ? await sha256Hex(input.photo_data) : '');
        if (photoHash && posts.some(p => p.store_id === input.store_id && p.photo_hash === photoHash)) {
          const e = new Error('这张照片已经发过啦，请不要重复上传同一张照片');
          e.code = 'DUPLICATE_PHOTO';
          throw e;
        }
        const dedupKey = buildDedupKey(input.store_id, input.item_code, input.sale_until);
        const sameDeal = posts.filter(p => p.dedup_key === dedupKey);
        const rank = sameDeal.length + 1;
        const tokenReward = tokenRewardForConfirmRank(rank);
        const nowMs = Date.now();
        const orig = Math.round(Number(input.original_price) * 100) / 100;
        const curr = Math.round(Number(input.current_price) * 100) / 100;
        const disc = input.discount_amount != null && input.discount_amount !== ''
          ? Math.max(0, Math.round(Number(input.discount_amount) * 100) / 100)
          : Math.max(0, Math.round((orig - curr) * 100) / 100);
        const post = {
          id: 'post-' + nowMs + '-' + Math.random().toString(36).slice(2, 7),
          uid,
          nickname: String(input.nickname || '匿名邻友').slice(0, 20),
          store_id: String(input.store_id),
          item_code: String(input.item_code).trim(),
          item_name: String(input.item_name).trim().slice(0, 120),
          original_price: orig,
          current_price: curr,
          discount_amount: disc,
          saved_amount: input.saved_amount != null ? Math.max(0, Math.round(Number(input.saved_amount) * 100) / 100) : disc,
          sale_until: String(input.sale_until || '').trim().slice(0, 32),
          photo_data: input.photo_data || null,
          photo_hash: photoHash || null,
          source: input.source === '调价分享' ? '调价分享' : '论坛实拍',
          dedup_key: dedupKey,
          confirm_count: 1,
          token_reward: tokenReward,
          gps_verified: !!input.gps_verified,
          gps_distance_m: typeof input.gps_distance_m === 'number' ? input.gps_distance_m : null,
          masked_member_no: !!input.masked_member_no,
          note: String(input.note || '').trim().slice(0, 500),
          created_at: new Date(nowMs).toISOString(),
          created_at_ms: nowMs,
          updated_at: new Date(nowMs).toISOString()
        };
        posts.unshift(post);
        write(K_POST, posts);
        return { post, sameDealCount: rank, tokenReward };
      },
      async toggleConfirm(uid, postId) {
        if (!uid) throw new Error('请先登录');
        const posts = read(K_POST, []);
        const idx = posts.findIndex(p => p.id === postId);
        if (idx < 0) throw new Error('帖子不存在');
        const confs = read(K_CONF, {});
        const key = postId + '::' + uid;
        let confirmed;
        if (confs[key]) {
          delete confs[key];
          posts[idx].confirm_count = Math.max(1, (posts[idx].confirm_count || 1) - 1);
          confirmed = false;
        } else {
          confs[key] = { uid, created_at: new Date().toISOString() };
          posts[idx].confirm_count = (posts[idx].confirm_count || 1) + 1;
          confirmed = true;
        }
        posts[idx].updated_at = new Date().toISOString();
        write(K_CONF, confs);
        write(K_POST, posts);
        return { confirmed, confirm_count: posts[idx].confirm_count };
      },
      async hasConfirmed(uid, postId) {
        const confs = read(K_CONF, {});
        return !!confs[postId + '::' + uid];
      },
      async listComments(postId) {
        const map = read(K_COMM, {});
        return (map[postId] || []).slice().sort((a, b) => (a.created_at_ms || 0) - (b.created_at_ms || 0));
      },
      async addComment(uid, postId, nickname, text) {
        if (!uid) throw new Error('请先登录');
        const clean = String(text || '').trim().slice(0, 300);
        if (!clean) throw new Error('评论不能为空');
        const map = read(K_COMM, {});
        const list = map[postId] || [];
        const nowMs = Date.now();
        const item = {
          id: 'c-' + nowMs + '-' + Math.random().toString(36).slice(2, 6),
          uid,
          nickname: String(nickname || '匿名邻友').slice(0, 20),
          text: clean,
          created_at: new Date(nowMs).toISOString(),
          created_at_ms: nowMs
        };
        list.push(item);
        map[postId] = list;
        write(K_COMM, map);
        return item;
      },
      async deletePost(uid, postId) {
        const posts = read(K_POST, []);
        const target = posts.find(p => p.id === postId);
        if (!target) return;
        if (target.uid !== uid) { const e = new Error('只能删除自己发布的帖子'); e.code = 'PERMISSION_DENIED'; throw e; }
        write(K_POST, posts.filter(p => p.id !== postId));
      }
    };
  }

  const api = {
    GPS_CHECK_ENABLED,
    GPS_MAX_DISTANCE_M,
    CHANNELS,
    getChannel,
    mapStoreCodeToChannel,
    SENSITIVE_WORDS,
    normalizeNickname,
    validateNickname,
    haversineMeters,
    formatDistance,
    evaluateGpsProximity,
    checkStoreGps,
    buildDedupKey,
    validateThreeTuple,
    tokenRewardForConfirmRank,
    sha256Hex,
    formatRelativeTime,
    adjustItemKey,
    getAdjustStatus,
    setAdjustStatus,
    saveForumDraft,
    loadForumDraft,
    clearForumDraft,
    makeSamplePhotoSvg,
    createLocalStore
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.CommunityCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
