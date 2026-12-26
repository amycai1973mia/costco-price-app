// Costco 小票助手 / Mini Cost —— 云端总库（Firebase）共用模块（v3 含社区 nicknames & forum_posts）
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore, collection, addDoc, getDocs, getDoc, setDoc, deleteDoc, doc,
  query, where, orderBy, limit, startAfter, runTransaction, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const app = initializeApp({
  apiKey: 'AIzaSyCOEJMsFCO0SPMMG3QC6F3d0pZm1D3PExE',
  authDomain: 'costco-price-app-amy.firebaseapp.com',
  projectId: 'costco-price-app-amy',
  storageBucket: 'costco-price-app-amy.firebasestorage.app',
  messagingSenderId: '594204398090',
  appId: '1:594204398090:web:8f10e36a5e4c5fdcbc45f3'
});
const auth = getAuth(app);
const db = getFirestore(app);

let firstState;
const ready = new Promise(r => { firstState = r; });
onAuthStateChanged(auth, u => { firstState(u); });

// 2026-12-15：按 Amy 要求改为「用 Google 账号登录」，不再用邮箱 + 密码，也不再注册。
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const redirectDone = getRedirectResult(auth).catch(e => { window.__googleRedirectError = e; return null; });

const tr = (k, v) => (window.I18N ? window.I18N.T(k, v) : k);
let _overlayP = null;
function overlay() {
  if (_overlayP) return _overlayP;
  return (_overlayP = new Promise(resolve => {
    const d = document.createElement('div');
    d.id = 'cloudLogin';
    d.style.cssText = 'position:relative;z-index:5;margin:8px 12px;background:#fff;border:1px solid #cbd5e1;border-radius:12px;padding:10px 12px;box-shadow:0 1px 4px rgba(15,23,42,.08)';
    d.innerHTML = '<div style="font-size:15px;line-height:1.45">'
      + '<div style="font-size:24px;font-weight:700;margin-bottom:6px">' + tr('登录 Mini Cost') + '</div>'
      + '<p style="font-size:15px;color:#555;margin:0 0 10px">' + tr('用 Google 账号登录后，小票和待购会存进云端，换手机也能查到。') + '</p>'
      + '<button id="clGoogle" style="width:100%;font-size:16px;padding:10px;margin-top:6px;min-height:44px;background:#fff;color:#1f1f1f;border:2px solid #747775;border-radius:12px;display:flex;align-items:center;justify-content:center;gap:10px">'
      + '<svg width="22" height="22" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.2C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 6.9-10.3 6.9-17.7z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.9-6.2z"/><path fill="#34A853" d="M24 48c6.3 0 11.6-2.1 15.5-5.7l-7.7-6c-2.1 1.4-4.9 2.3-7.8 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.9 6.2C6.5 42.6 14.6 48 24 48z"/></svg>'
      + tr('用 Google 账号登录') + '</button>'
      + '<p id="clMsg" style="color:#b00020;font-size:16px;min-height:1em"></p></div>';
    document.body.insertBefore(d, document.body.firstChild);
    const msg = t => { d.querySelector('#clMsg').textContent = t; };
    const errTxt = e => {
      const c = (e && e.code) || '';
      if (/popup-closed-by-user|cancelled-popup-request/.test(c)) return tr('登录窗口关掉了，请再点一次。');
      if (/unauthorized-domain/.test(c)) return tr('这个网址还没被允许登录，请联系管理员。');
      if (/operation-not-allowed/.test(c)) return tr('Google 登录还没在后台打开，请联系管理员。');
      if (/network-request-failed/.test(c)) return tr('网络不通，请检查网络后再试。');
      return tr('没成功：{e}', { e: (e && e.message || e) });
    };
    redirectDone.then(r => { if (r && r.user) { d.remove(); resolve(r.user); } else if (window.__googleRedirectError) { msg(errTxt(window.__googleRedirectError)); } });
    d.querySelector('#clGoogle').onclick = async () => {
      msg(tr('请在 Google 窗口里选账号…'));
      try {
        const c = await signInWithPopup(auth, googleProvider);
        d.remove(); resolve(c.user);
      } catch (e) {
        const c = (e && e.code) || '';
        if (/popup-blocked|operation-not-supported-in-this-environment|web-storage-unsupported/.test(c)) {
          msg(tr('正在跳转到 Google 登录…'));
          try { await signInWithRedirect(auth, googleProvider); } catch (e2) { msg(errTxt(e2)); }
          return;
        }
        msg(errTxt(e));
      }
    };
  }));
}

function showLoginBanner() {
  if (isTestEntry()) return;
  if (auth.currentUser) return;
  if (document.getElementById('cloudLogin')) return;
  overlay();
}
onAuthStateChanged(auth, u => {
  const d = document.getElementById('cloudLogin');
  if (u && d) d.remove();
  if (!u) showLoginBanner();
});

async function requireUser() {
  const u = (await ready) || auth.currentUser;
  return u || overlay();
}

function nowISO() { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; }
function clean(o) { return JSON.parse(JSON.stringify(o, (k, v) => v === undefined ? null : v)); }

function isTestEntry() {
  try { return new URLSearchParams(location.search).get('test') === '1' || localStorage.getItem('mini_cost_test_mode') === '1'; } catch (e) { return false; }
}
async function listMine(col) {
  const u = (await ready) || auth.currentUser;
  if (!u) { showLoginBanner(); return []; }
  const s = await getDocs(query(collection(db, col), where('userId', '==', u.uid)));
  return s.docs.map(x => ({ ...x.data(), id: x.id }));
}

// ---- Mini Cost v3 Community Cloud API (Firestore nicknames + forum_posts) ----
let _localStore = null;
function localCommunity() {
  if (!_localStore && window.CommunityCore) _localStore = window.CommunityCore.createLocalStore();
  return _localStore;
}
function useLocalCommunity() {
  return isTestEntry() || !!window.__FORCE_LOCAL_COMMUNITY || !auth.currentUser;
}
function currentLocalUid() {
  try {
    let id = localStorage.getItem('mini_cost_v3_local_uid');
    if (!id) { id = 'test-user-amy'; localStorage.setItem('mini_cost_v3_local_uid', id); }
    return id;
  } catch (_) { return 'test-user-amy'; }
}

const community = {
  isLocalMode: () => useLocalCommunity(),
  currentUid: () => (auth.currentUser ? auth.currentUser.uid : (isTestEntry() || window.__FORCE_LOCAL_COMMUNITY ? currentLocalUid() : null)),

  async getMyNickname() {
    if (useLocalCommunity()) {
      const uid = this.currentUid();
      return uid && localCommunity() ? localCommunity().getMyNickname(uid) : null;
    }
    const u = (await ready) || auth.currentUser;
    if (!u) return null;
    const snap = await getDoc(doc(db, 'users', u.uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return d && d.nickname ? { display_name: d.nickname, norm_key: d.nickname_norm, updated_at: d.nickname_updated_at } : null;
  },

  async registerOrUpdateNickname(rawName) {
    const CC = window.CommunityCore;
    if (!CC) throw new Error('CommunityCore not loaded');
    const v = CC.validateNickname(rawName);
    if (!v.ok) { const e = new Error(v.error); e.code = v.code; throw e; }

    if (useLocalCommunity()) {
      const uid = this.currentUid() || currentLocalUid();
      return localCommunity().registerOrUpdateNickname(uid, rawName);
    }

    const u = await requireUser();
    const userRef = doc(db, 'users', u.uid);
    const newNickRef = doc(db, 'nicknames', v.normKey);

    return runTransaction(db, async (tx) => {
      const [userSnap, targetNickSnap] = await Promise.all([tx.get(userRef), tx.get(newNickRef)]);
      if (targetNickSnap.exists() && targetNickSnap.data().uid !== u.uid) {
        const e = new Error('这个昵称已经被别人用啦，请换一个');
        e.code = 'NICKNAME_TAKEN';
        throw e;
      }
      const oldNorm = userSnap.exists() ? userSnap.data().nickname_norm : null;
      if (oldNorm && oldNorm !== v.normKey) {
        const oldNickRef = doc(db, 'nicknames', oldNorm);
        const oldSnap = await tx.get(oldNickRef);
        if (oldSnap.exists() && oldSnap.data().uid === u.uid) {
          tx.delete(oldNickRef);
        }
      }
      const nowIso = nowISO();
      const createdAt = (targetNickSnap.exists() && targetNickSnap.data().created_at) || nowIso;
      const nickPayload = {
        uid: u.uid,
        display_name: v.displayName,
        norm_key: v.normKey,
        created_at: createdAt,
        updated_at: nowIso
      };
      tx.set(newNickRef, nickPayload);
      tx.set(userRef, {
        nickname: v.displayName,
        nickname_norm: v.normKey,
        nickname_updated_at: nowIso
      }, { merge: true });
      return nickPayload;
    });
  },

  async listPostsPage({ storeId = '255', pageSize = 6, cursor = null } = {}) {
    if (useLocalCommunity()) {
      return localCommunity().listPostsPage({ storeId, pageSize, cursor });
    }
    const u = (await ready) || auth.currentUser;
    if (!u) { showLoginBanner(); return { items: [], hasMore: false, nextCursor: null }; }
    const base = [
      collection(db, 'forum_posts'),
      where('store_id', '==', storeId),
      orderBy('created_at_ms', 'desc'),
      limit(pageSize + 1)
    ];
    if (cursor) base.splice(3, 0, startAfter(cursor));
    const snap = await getDocs(query(...base));
    const docs = snap.docs;
    const hasMore = docs.length > pageSize;
    const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;
    const items = pageDocs.map(d => ({ ...d.data(), id: d.id }));
    const nextCursor = pageDocs.length ? pageDocs[pageDocs.length - 1] : null;
    return { items, hasMore, nextCursor };
  },

  async createPost(input) {
    const CC = window.CommunityCore;
    if (!CC) throw new Error('CommunityCore not loaded');
    const tuple = CC.validateThreeTuple(input);
    if (!tuple.ok) { const e = new Error(tuple.error); e.code = 'INVALID_TUPLE'; throw e; }

    if (useLocalCommunity()) {
      const uid = this.currentUid() || currentLocalUid();
      return localCommunity().createPost(uid, input);
    }

    const u = await requireUser();
    const photoHash = input.photo_hash || (input.photo_data ? await CC.sha256Hex(input.photo_data) : null);
    if (photoHash) {
      const dupSnap = await getDocs(query(collection(db, 'forum_posts'), where('photo_hash', '==', photoHash), limit(1)));
      if (!dupSnap.empty) {
        const e = new Error('这张照片已经发过啦，请不要重复上传同一张照片');
        e.code = 'DUPLICATE_PHOTO';
        throw e;
      }
    }
    const dedupKey = CC.buildDedupKey(input.store_id, input.item_code, input.sale_until);
    const sameSnap = await getDocs(query(collection(db, 'forum_posts'), where('dedup_key', '==', dedupKey), limit(20)));
    const rank = sameSnap.size + 1;
    const tokenReward = CC.tokenRewardForConfirmRank(rank);

    const nowMs = Date.now();
    const nowIso = nowISO();
    const orig = Math.round(Number(input.original_price) * 100) / 100;
    const curr = Math.round(Number(input.current_price) * 100) / 100;
    const disc = input.discount_amount != null && input.discount_amount !== ''
      ? Math.max(0, Math.round(Number(input.discount_amount) * 100) / 100)
      : Math.max(0, Math.round((orig - curr) * 100) / 100);

    const payload = {
      uid: u.uid,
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
      created_at: nowIso,
      created_at_ms: nowMs,
      updated_at: nowIso
    };
    const ref = await addDoc(collection(db, 'forum_posts'), payload);
    return { post: { ...payload, id: ref.id }, sameDealCount: rank, tokenReward };
  },

  async toggleConfirm(postId) {
    if (useLocalCommunity()) {
      const uid = this.currentUid() || currentLocalUid();
      return localCommunity().toggleConfirm(uid, postId);
    }
    const u = await requireUser();
    const postRef = doc(db, 'forum_posts', postId);
    const confRef = doc(db, 'forum_posts', postId, 'confirmations', u.uid);
    return runTransaction(db, async (tx) => {
      const [postSnap, confSnap] = await Promise.all([tx.get(postRef), tx.get(confRef)]);
      if (!postSnap.exists()) throw new Error('帖子不存在');
      const cur = Number(postSnap.data().confirm_count || 1);
      const nowIso = nowISO();
      if (confSnap.exists()) {
        const next = Math.max(1, cur - 1);
        tx.delete(confRef);
        tx.update(postRef, { confirm_count: next, updated_at: nowIso });
        return { confirmed: false, confirm_count: next };
      } else {
        const next = cur + 1;
        tx.set(confRef, { uid: u.uid, created_at: nowIso });
        tx.update(postRef, { confirm_count: next, updated_at: nowIso });
        return { confirmed: true, confirm_count: next };
      }
    });
  },

  async hasConfirmed(postId) {
    if (useLocalCommunity()) {
      const uid = this.currentUid();
      return uid ? localCommunity().hasConfirmed(uid, postId) : false;
    }
    const u = (await ready) || auth.currentUser;
    if (!u) return false;
    const snap = await getDoc(doc(db, 'forum_posts', postId, 'confirmations', u.uid));
    return snap.exists();
  },

  async listComments(postId) {
    if (useLocalCommunity()) return localCommunity().listComments(postId);
    const snap = await getDocs(query(collection(db, 'forum_posts', postId, 'comments'), orderBy('created_at_ms', 'asc'), limit(100)));
    return snap.docs.map(d => ({ ...d.data(), id: d.id }));
  },

  async addComment(postId, nickname, text) {
    if (useLocalCommunity()) {
      const uid = this.currentUid() || currentLocalUid();
      return localCommunity().addComment(uid, postId, nickname, text);
    }
    const u = await requireUser();
    const nowMs = Date.now();
    const payload = {
      uid: u.uid,
      nickname: String(nickname || '匿名邻友').slice(0, 20),
      text: String(text || '').trim().slice(0, 300),
      created_at: nowISO(),
      created_at_ms: nowMs
    };
    const ref = await addDoc(collection(db, 'forum_posts', postId, 'comments'), payload);
    return { ...payload, id: ref.id };
  },

  async deletePost(postId) {
    if (useLocalCommunity()) {
      const uid = this.currentUid() || currentLocalUid();
      return localCommunity().deletePost(uid, postId);
    }
    await requireUser();
    await deleteDoc(doc(db, 'forum_posts', String(postId)));
  }
};

window.Cloud = {
  ready, requireUser,
  user: () => auth.currentUser,
  logout: () => signOut(auth),
  community,
  async receiptsAll() { return (await listMine('receipts')).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))); },
  async receiptAdd(rec) {
    const u = await requireUser();
    const r = clean({ ...rec }); delete r.id;
    r.userId = u.uid; r.created_at = r.created_at || nowISO(); r.server_time = serverTimestamp();
    const ref = await addDoc(collection(db, 'receipts'), r); return ref.id;
  },
  async receiptDelete(id) { await requireUser(); await deleteDoc(doc(db, 'receipts', String(id))); },
  async wishAll() { return (await listMine('wishlist')).filter(r => r.is_active !== false).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))); },
  async wishAdd(rec) {
    const u = await requireUser();
    const all = await this.wishAll();
    if (rec.item_code && all.some(r => r.item_code === rec.item_code)) return 'dup';
    const p = parseFloat(rec.price);
    await addDoc(collection(db, 'wishlist'), {
      userId: u.uid, item_code: String(rec.item_code || ''), item_name: String(rec.item_name || ''),
      price: isNaN(p) ? null : p, source: String(rec.source || 'manual'), created_at: rec.created_at || nowISO(), is_active: true
    });
    return 'ok';
  },
  async wishDelete(id) { await requireUser(); await deleteDoc(doc(db, 'wishlist', String(id))); }
};
window.dispatchEvent(new Event('cloud-ready'));
