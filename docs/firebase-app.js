// Costco 小票助手 —— 云端总库（Firebase）共用模块
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, collection, addDoc, getDocs, deleteDoc, doc, query, where, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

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

function overlay() {
  return new Promise(resolve => {
    const d = document.createElement('div');
    d.id = 'cloudLogin';
    d.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:14px';
    d.innerHTML = `<div style="background:#fff;border-radius:16px;padding:20px;max-width:400px;width:100%;font-size:18px;line-height:1.5">
      <div style="font-size:24px;font-weight:700;margin-bottom:6px">登录 Costco 小票助手</div>
      <p style="font-size:15px;color:#555;margin:0 0 10px">登录后，确认入库的小票和待购会存进云端总库，换手机也能查到。</p>
      <input id="clEmail" type="email" placeholder="邮箱" autocomplete="email" style="width:100%;font-size:19px;padding:12px;margin:6px 0;border:1px solid #999;border-radius:10px">
      <input id="clPass" type="password" placeholder="密码（至少 6 位）" autocomplete="current-password" style="width:100%;font-size:19px;padding:12px;margin:6px 0;border:1px solid #999;border-radius:10px">
      <button id="clLogin" style="width:100%;font-size:21px;padding:13px;margin-top:8px;background:#005daa;color:#fff;border:0;border-radius:12px">登录</button>
      <button id="clReg" style="width:100%;font-size:19px;padding:12px;margin-top:8px;background:#fff;color:#005daa;border:2px solid #005daa;border-radius:12px">第一次用？注册新账号</button>
      <p id="clMsg" style="color:#b00020;font-size:16px;min-height:1em"></p></div>`;
    document.body.appendChild(d);
    const msg = t => { d.querySelector('#clMsg').textContent = t; };
    const errTxt = e => {
      const c = (e && e.code) || '';
      if (/invalid-credential|wrong-password|user-not-found/.test(c)) return '邮箱或密码不对。';
      if (/email-already-in-use/.test(c)) return '这个邮箱已经注册过了，请直接登录。';
      if (/weak-password/.test(c)) return '密码太短，至少 6 位。';
      if (/invalid-email/.test(c)) return '邮箱格式不对。';
      if (/unauthorized-domain/.test(c)) return '这个网址还没被允许登录，请联系管理员。';
      return '没成功：' + (e && e.message || e);
    };
    const go = async fn => {
      const em = d.querySelector('#clEmail').value.trim(), pw = d.querySelector('#clPass').value;
      if (!em || !pw) { msg('请填邮箱和密码。'); return; }
      msg('请稍等…');
      try { const c = await fn(auth, em, pw); d.remove(); resolve(c.user); } catch (e) { msg(errTxt(e)); }
    };
    d.querySelector('#clLogin').onclick = () => go(signInWithEmailAndPassword);
    d.querySelector('#clReg').onclick = () => go(createUserWithEmailAndPassword);
  });
}

async function requireUser() {
  const u = (await ready) || auth.currentUser;
  return u || overlay();
}

function nowISO() { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; }
function clean(o) { return JSON.parse(JSON.stringify(o, (k, v) => v === undefined ? null : v)); }

async function listMine(col) {
  const u = await requireUser();
  const s = await getDocs(query(collection(db, col), where('userId', '==', u.uid)));
  return s.docs.map(x => ({ ...x.data(), id: x.id }));
}

window.Cloud = {
  ready, requireUser,
  user: () => auth.currentUser,
  logout: () => signOut(auth),
  // 小票：商品明细（含每件的折扣、环保费、押金）嵌在 items 数组里
  async receiptsAll() { return (await listMine('receipts')).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))); },
  async receiptAdd(rec) {
    const u = await requireUser();
    const r = clean({ ...rec }); delete r.id;
    r.userId = u.uid; r.created_at = r.created_at || nowISO(); r.server_time = serverTimestamp();
    const ref = await addDoc(collection(db, 'receipts'), r); return ref.id;
  },
  async receiptDelete(id) { await requireUser(); await deleteDoc(doc(db, 'receipts', String(id))); },
  // 待购：只有商品代码、名称、价格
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
