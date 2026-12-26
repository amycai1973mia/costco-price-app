// Mini Cost v3 Community UI Controller (255 Coquitlam MVP)
(function () {
  'use strict';

  const CC = window.CommunityCore;
  const RM = window.ReceiptMask;
  const $ = id => document.getElementById(id);
  const esc = s => (window.Shell ? window.Shell.esc(s) : String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])));
  const isEn = () => !!(window.I18N && window.I18N.lang() === 'en');

  const PAGE_SIZE = 6;
  let activeChannel = '255';
  let myNickname = null;
  let posts = [];
  let nextCursor = null;
  let hasMore = false;
  let loading = false;
  let draftPhotoDataUrl = null;
  let draftMasked = false;
  let draftAdjustKey = null;
  let pendingAfterNick = null;

  // Wait for Cloud module (ES module loads asynchronously)
  function getApi() {
    if (window.Cloud && window.Cloud.community) return window.Cloud.community;
    if (!window.__fallbackCommunityApi) {
      const store = CC.createLocalStore();
      const uid = 'test-user-amy';
      window.__fallbackCommunityApi = {
        isLocalMode: () => true,
        currentUid: () => uid,
        getMyNickname: () => store.getMyNickname(uid),
        registerOrUpdateNickname: name => store.registerOrUpdateNickname(uid, name),
        listPostsPage: opts => store.listPostsPage(opts),
        createPost: input => store.createPost(uid, input),
        toggleConfirm: id => store.toggleConfirm(uid, id),
        hasConfirmed: id => store.hasConfirmed(uid, id),
        listComments: id => store.listComments(id),
        addComment: (id, nick, text) => store.addComment(uid, id, nick, text),
        deletePost: id => store.deletePost(uid, id)
      };
    }
    return window.__fallbackCommunityApi;
  }

  function openCommSheet(id) { const el = $(id); if (el) el.classList.add('open'); }
  function closeCommSheet(id) { const el = $(id); if (el) el.classList.remove('open'); }

  // Close sheet listeners
  document.addEventListener('click', e => {
    const closeBtn = e.target.closest && e.target.closest('[data-close-comm]');
    if (closeBtn) { closeCommSheet(closeBtn.getAttribute('data-close-comm')); return; }
    if (e.target.classList && e.target.classList.contains('comm-sheet')) {
      e.target.classList.remove('open');
    }
  });

  // ---- Channel Tabs ----
  function renderChannels() {
    const bar = $('channelBar');
    if (!bar) return;
    bar.innerHTML = CC.CHANNELS.map(ch => {
      const label = isEn() ? ch.nameEn : ch.name;
      const badge = ch.enabled ? '' : '<span class="soon">' + (isEn() ? 'Soon' : '即将开放') + '</span>';
      return '<button type="button" role="tab" aria-selected="' + (ch.id === activeChannel) + '" class="ch-tab' + (ch.id === activeChannel ? ' on' : '') + '" data-ch="' + ch.id + '">' + esc(label) + badge + '</button>';
    }).join('');
    bar.querySelectorAll('.ch-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        activeChannel = btn.getAttribute('data-ch');
        renderChannels();
        loadFeed(true);
      });
    });
  }

  // ---- Nickname UI ----
  async function refreshNickname() {
    const api = getApi();
    myNickname = await api.getMyNickname();
    const btn = $('nickBtn');
    if (btn) {
      btn.textContent = myNickname ? ('@' + myNickname.display_name) : (isEn() ? 'Set Nickname' : '设置昵称');
    }
  }

  function openNicknameModal(afterCb) {
    pendingAfterNick = afterCb || null;
    $('nickInput').value = myNickname ? myNickname.display_name : '';
    $('nickMsg').textContent = '';
    $('nickMsg').className = 'cmsg';
    openCommSheet('nickSheet');
    setTimeout(() => { try { $('nickInput').focus(); } catch (_) {} }, 60);
  }

  $('nickBtn').addEventListener('click', () => openNicknameModal(null));
  $('nickSaveBtn').addEventListener('click', async () => {
    const raw = $('nickInput').value;
    const msg = $('nickMsg');
    msg.textContent = '保存中…';
    msg.className = 'cmsg';
    try {
      const saved = await getApi().registerOrUpdateNickname(raw);
      myNickname = saved;
      $('nickBtn').textContent = '@' + saved.display_name;
      msg.textContent = '已保存昵称：@' + saved.display_name;
      msg.className = 'cmsg ok';
      if (window.Shell) window.Shell.toast('昵称已保存：@' + saved.display_name);
      setTimeout(() => {
        closeCommSheet('nickSheet');
        if (typeof pendingAfterNick === 'function') {
          const cb = pendingAfterNick;
          pendingAfterNick = null;
          cb();
        }
      }, 250);
    } catch (e) {
      msg.textContent = (e && e.message) || '昵称保存失败';
      msg.className = 'cmsg err';
    }
  });

  // ---- Waterfall Feed Rendering ----
  function renderCard(p) {
    const imgSrc = p.photo_data || CC.makeSamplePhotoSvg(p.item_name, p.current_price, p.original_price, '#0f4c81');
    const isShare = p.source === '调价分享';
    const disc = Number(p.discount_amount || 0);
    const rel = CC.formatRelativeTime(p.created_at_ms, Date.now(), isEn());
    return '<article class="wf-card" data-post-id="' + esc(p.id) + '">'
      + '<div class="wf-img-wrap">'
      +   '<img src="' + esc(imgSrc) + '" alt="' + esc(p.item_name) + '" loading="lazy">'
      +   '<div class="wf-badges">'
      +     '<span class="wf-badge' + (isShare ? ' share' : '') + '">' + esc(p.source || '论坛实拍') + '</span>'
      +     (CC.GPS_CHECK_ENABLED && p.gps_verified ? '<span class="wf-badge gps">📍 近店</span>' : '')
      +   '</div>'
      + '</div>'
      + '<div class="wf-body">'
      +   '<div class="wf-title">' + esc(p.item_name) + '</div>'
      +   '<div class="wf-prices">'
      +     '<span class="wf-now">$' + Number(p.current_price).toFixed(2) + '</span>'
      +     (Number(p.original_price) > Number(p.current_price) ? '<span class="wf-orig">$' + Number(p.original_price).toFixed(2) + '</span>' : '')
      +   '</div>'
      +   (disc > 0 ? '<div><span class="wf-disc">省 $' + disc.toFixed(2) + '</span></div>' : '')
      +   '<div class="wf-confirm">✓ 已有 ' + Number(p.confirm_count || 1) + ' 位网友实拍确认</div>'
      +   '<div class="wf-meta"><span class="wf-nick">@' + esc(p.nickname || '匿名邻友') + '</span><span class="wf-time">' + esc(rel) + '</span></div>'
      + '</div>'
      + '</article>';
  }

  function renderFeedList() {
    const wf = $('waterfall');
    if (!wf) return;
    if (!posts.length) {
      wf.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:32px 12px;color:#5b6570">这个频道还没有帖子，点右下角「＋ 发帖」发布第一条实拍吧！</div>';
    } else {
      wf.innerHTML = posts.map(renderCard).join('');
      wf.querySelectorAll('.wf-card').forEach(card => {
        card.addEventListener('click', () => {
          const id = card.getAttribute('data-post-id');
          const post = posts.find(x => x.id === id);
          if (post) openDetailSheet(post);
        });
      });
    }
    const btn = $('loadMoreBtn');
    const end = $('loadMoreEnd');
    if (hasMore) {
      btn.style.display = 'inline-block';
      btn.disabled = false;
      btn.textContent = '加载更多';
      end.style.display = 'none';
    } else {
      btn.style.display = 'none';
      end.style.display = posts.length ? 'block' : 'none';
      end.textContent = '已显示全部 ' + posts.length + ' 条帖子';
    }
  }

  async function loadFeed(reset) {
    const ch = CC.getChannel(activeChannel);
    const notice = $('channelNotice');
    const wf = $('waterfall');
    const lm = $('loadMoreWrap');
    const fab = $('fabPostBtn');

    if (!ch || !ch.enabled) {
      notice.style.display = 'block';
      notice.innerHTML = '<h2>' + esc(ch ? ch.name : activeChannel) + '</h2>'
        + '<p>首发先打通 <b>255 高贵林 Ottawa 街</b> 频道全流程，其余 7 个大温门店频道即将开放。</p>'
        + '<button type="button" id="backTo255Btn" class="cbtn pri" style="max-width:240px;margin:0 auto">回到 255 高贵林频道</button>';
      $('backTo255Btn').addEventListener('click', () => { activeChannel = '255'; renderChannels(); loadFeed(true); });
      wf.innerHTML = '';
      lm.style.display = 'none';
      fab.style.display = 'none';
      return;
    }

    notice.style.display = 'none';
    lm.style.display = 'block';
    fab.style.display = 'flex';

    if (loading) return;
    loading = true;
    if (reset) { posts = []; nextCursor = null; hasMore = false; try { window.scrollTo(0, 0); } catch (_) {} }
    try {
      const res = await getApi().listPostsPage({ storeId: activeChannel, pageSize: PAGE_SIZE, cursor: reset ? null : nextCursor });
      if (reset) posts = res.items || [];
      else posts = posts.concat(res.items || []);
      nextCursor = res.nextCursor || null;
      hasMore = !!res.hasMore;
      renderFeedList();
    } catch (e) {
      if (window.Shell) window.Shell.toast('加载失败：' + ((e && e.message) || e));
    } finally {
      loading = false;
    }
  }

  // ---- Pull-to-refresh (touch gesture + top button) ----
  let touchStartY = 0;
  let pulling = false;
  document.addEventListener('touchstart', e => {
    if (window.scrollY <= 0 && e.touches && e.touches.length === 1) {
      touchStartY = e.touches[0].clientY;
      pulling = true;
    }
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!pulling) return;
    const dy = e.touches[0].clientY - touchStartY;
    if (dy > 45 && window.scrollY <= 0) {
      $('ptrBar').classList.add('active');
      $('ptrBar').textContent = dy > 80 ? '松手立即刷新' : '继续下拉刷新…';
    }
  }, { passive: true });
  document.addEventListener('touchend', async () => {
    if (!pulling) return;
    pulling = false;
    const ptr = $('ptrBar');
    if (ptr.classList.contains('active')) {
      ptr.textContent = '刷新中…';
      await loadFeed(true);
      ptr.textContent = '已刷新 ✓';
      setTimeout(() => ptr.classList.remove('active'), 400);
    }
  });

  $('refreshFeedBtn').addEventListener('click', async () => {
    const ptr = $('ptrBar');
    ptr.classList.add('active');
    ptr.textContent = '刷新中…';
    await loadFeed(true);
    ptr.textContent = '已刷新 ✓';
    setTimeout(() => ptr.classList.remove('active'), 450);
  });

  // ---- Infinite Scroll + Load More button ----
  $('loadMoreBtn').addEventListener('click', () => { if (hasMore && !loading) loadFeed(false); });
  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(entries => {
      if (entries.some(en => en.isIntersecting) && hasMore && !loading && posts.length > 0 && window.scrollY > 100) loadFeed(false);
    }, { rootMargin: '120px' });
    io.observe($('scrollSentinel'));
  }

  // ---- Post Detail & Comments Sheet ----
  async function openDetailSheet(post) {
    const api = getApi();
    const [confirmed, comments] = await Promise.all([
      api.hasConfirmed(post.id),
      api.listComments(post.id)
    ]);
    const imgSrc = post.photo_data || CC.makeSamplePhotoSvg(post.item_name, post.current_price, post.original_price, '#0f4c81');
    const rel = CC.formatRelativeTime(post.created_at_ms, Date.now(), isEn());
    const ch = CC.getChannel(post.store_id);

    $('detailTitle').textContent = post.item_name;
    $('detailContent').innerHTML = ''
      + '<img class="detail-photo" src="' + esc(imgSrc) + '" alt="' + esc(post.item_name) + '">'
      + (post.masked_member_no ? '<div style="margin-bottom:8px"><span class="mask-tag">🔒 会员号已自动打码</span></div>' : '')
      + '<div class="detail-price-box">'
      +   '<div><span style="font-size:26px;font-weight:800;color:#d6336c">$' + Number(post.current_price).toFixed(2) + '</span> '
      +   '<span style="font-size:15px;color:#5b6570;text-decoration:line-through">$' + Number(post.original_price).toFixed(2) + '</span></div>'
      +   '<span class="wf-disc" style="font-size:14px">折扣省 $' + Number(post.discount_amount || 0).toFixed(2) + '</span>'
      + '</div>'
      + '<div class="detail-meta-list">'
      +   '<div><b>品号：</b>#' + esc(post.item_code) + ' · <b>来源：</b>' + esc(post.source) + '</div>'
      +   '<div><b>门店频道：</b>' + esc(ch ? ch.name : post.store_id) + '</div>'
      +   (post.sale_until ? '<div><b>折扣期限：</b>' + esc(post.sale_until) + '</div>' : '')
      +   '<div><b>发布者：</b>@' + esc(post.nickname) + ' · ' + esc(rel) + '</div>'
      +   (CC.GPS_CHECK_ENABLED ? ('<div><b>近店校验：</b>' + (post.gps_verified ? ('✅ 已通过（距店约 ' + CC.formatDistance(post.gps_distance_m) + '）') : '未经过近店定位（离店分享）') + '</div>') : '')
      +   (post.note ? '<div><b>说明：</b>' + esc(post.note) + '</div>' : '')
      + '</div>'
      + '<button type="button" id="detailConfirmBtn" class="cbtn ' + (confirmed ? 'sec' : 'pink') + '" style="margin-bottom:14px">'
      +   (confirmed ? '✓ 已确认（已有 ' + Number(post.confirm_count || 1) + ' 位网友实拍确认）' : '👍 我也在店里看到（确认 +1，现有 ' + Number(post.confirm_count || 1) + ' 位）')
      + '</button>'
      + '<h3 style="margin:0 0 6px;font-size:16px">评论区（' + comments.length + '）</h3>'
      + '<div id="detailCommentList" class="comment-list">'
      +   (comments.length ? comments.map(c => '<div class="comment-item"><div class="comment-head"><b>@' + esc(c.nickname) + '</b><span>' + esc(CC.formatRelativeTime(c.created_at_ms, Date.now(), isEn())) + '</span></div><div class="comment-text">' + esc(c.text) + '</div></div>').join('') : '<div style="font-size:14px;color:#5b6570">还没有评论，快来抢沙发～</div>')
      + '</div>'
      + '<div class="comment-form">'
      +   '<input id="detailCommentInput" class="cinput" type="text" maxlength="300" placeholder="写条评论（匿名显示您的昵称）">'
      +   '<button type="button" id="detailCommentSend" class="cbtn pri">发送</button>'
      + '</div>';

    $('detailConfirmBtn').addEventListener('click', async () => {
      try {
        const r = await api.toggleConfirm(post.id);
        post.confirm_count = r.confirm_count;
        renderFeedList();
        openDetailSheet(post);
      } catch (e) {
        if (window.Shell) window.Shell.toast((e && e.message) || '操作失败');
      }
    });

    $('detailCommentSend').addEventListener('click', async () => {
      const text = $('detailCommentInput').value.trim();
      if (!text) return;
      if (!myNickname) {
        openNicknameModal(() => $('detailCommentSend').click());
        return;
      }
      try {
        await api.addComment(post.id, myNickname.display_name, text);
        openDetailSheet(post);
      } catch (e) {
        if (window.Shell) window.Shell.toast((e && e.message) || '评论失败');
      }
    });

    openCommSheet('detailSheet');
  }

  // ---- Post Composer（2026-12-25：发帖不再要求 GPS 定位）----

  function syncAutoDiscount() {
    const o = parseFloat($('postOrig').value);
    const c = parseFloat($('postCurr').value);
    if (!isNaN(o) && !isNaN(c) && o >= c) {
      const d = (o - c).toFixed(2);
      $('postDisc').value = d;
      if (!$('postSaved').value) $('postSaved').value = d;
    }
  }
  $('postOrig').addEventListener('input', syncAutoDiscount);
  $('postCurr').addEventListener('input', syncAutoDiscount);

  // Auto-mask uploaded receipt/tag photo
  $('postPhotoInput').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    $('composeMsg').textContent = '正在自动打码小票会员号…';
    $('composeMsg').className = 'cmsg';
    try {
      const masked = await RM.maskReceiptImage(file, { maskFooter: true });
      draftPhotoDataUrl = masked.dataUrl;
      draftMasked = true;
      $('postPhotoImg').src = masked.dataUrl;
      $('postPhotoPreview').style.display = 'block';
      $('postMaskBadge').textContent = '🔒 会员号已自动打码（已保护 ' + masked.maskedCount + ' 处敏感区）';
      $('composeMsg').textContent = '照片已自动打码会员号，确认无误即可发布。';
      $('composeMsg').className = 'cmsg ok';
    } catch (err) {
      $('composeMsg').textContent = '照片处理失败：' + ((err && err.message) || err);
      $('composeMsg').className = 'cmsg err';
    }
  });

  function openComposer(draft) {
    $('composeMsg').textContent = '';
    $('composeMsg').className = 'cmsg';
    draftPhotoDataUrl = null;
    draftMasked = false;
    draftAdjustKey = null;
    $('postPhotoInput').value = '';
    $('postPhotoPreview').style.display = 'none';

    if (draft) {
      $('composeTitle').textContent = draft.source === '调价分享' ? '分享调价到论坛（草稿）' : '发布社区实拍';
      $('postStore').value = '255';
      $('postSource').value = draft.source === '调价分享' ? '调价分享' : '论坛实拍';
      $('postCode').value = draft.item_code || '';
      $('postName').value = draft.item_name || '';
      $('postOrig').value = draft.original_price != null ? Number(draft.original_price).toFixed(2) : '';
      $('postCurr').value = draft.current_price != null ? Number(draft.current_price).toFixed(2) : '';
      $('postDisc').value = draft.discount_amount != null ? Number(draft.discount_amount).toFixed(2) : '';
      $('postSaved').value = draft.saved_amount != null ? Number(draft.saved_amount).toFixed(2) : '';
      $('postUntil').value = draft.sale_until || '';
      $('postNote').value = draft.note ? RM.maskMemberText(draft.note) : '';
      draftAdjustKey = draft.adjust_key || null;
      if (draft.photo_data) {
        draftPhotoDataUrl = draft.photo_data;
        draftMasked = !!draft.masked_member_no;
        $('postPhotoImg').src = draft.photo_data;
        $('postPhotoPreview').style.display = 'block';
        $('postMaskBadge').textContent = draftMasked ? '🔒 小票截图会员号已自动打码' : '已附带照片';
      }
    } else {
      $('composeTitle').textContent = '发布社区实拍';
      $('postStore').value = '255';
      $('postSource').value = '论坛实拍';
      $('postCode').value = '';
      $('postName').value = '';
      $('postOrig').value = '';
      $('postCurr').value = '';
      $('postDisc').value = '';
      $('postSaved').value = '';
      $('postUntil').value = '';
      $('postNote').value = '';
    }
    openCommSheet('composeSheet');
  }

  $('fabPostBtn').addEventListener('click', () => {
    if (!myNickname) {
      openNicknameModal(() => openComposer(null));
    } else {
      openComposer(null);
    }
  });

  $('submitPostBtn').addEventListener('click', async () => {
    const msg = $('composeMsg');
    if (!myNickname) {
      openNicknameModal(() => $('submitPostBtn').click());
      return;
    }
    const source = $('postSource').value;
    const storeId = $('postStore').value;

    const payload = {
      nickname: myNickname.display_name,
      store_id: storeId,
      source,
      item_code: $('postCode').value.trim(),
      item_name: $('postName').value.trim(),
      original_price: parseFloat($('postOrig').value),
      current_price: parseFloat($('postCurr').value),
      discount_amount: $('postDisc').value !== '' ? parseFloat($('postDisc').value) : undefined,
      saved_amount: $('postSaved').value !== '' ? parseFloat($('postSaved').value) : undefined,
      sale_until: $('postUntil').value.trim(),
      photo_data: draftPhotoDataUrl,
      masked_member_no: draftMasked,
      // 与已部署规则兼容：gps_verified 必须是 bool，gps_distance_m 可为 null。关闭近店校验时固定写 false / null。
      gps_verified: false,
      gps_distance_m: null,
      note: RM.maskMemberText($('postNote').value.trim())
    };

    const btn = $('submitPostBtn');
    btn.disabled = true;
    msg.textContent = '发布中…';
    msg.className = 'cmsg';
    try {
      const res = await getApi().createPost(payload);
      if (draftAdjustKey) {
        CC.setAdjustStatus(draftAdjustKey, 'shared');
      }
      CC.clearForumDraft();
      closeCommSheet('composeSheet');
      if (window.Shell) {
        window.Shell.toast('发布成功！获得 ' + res.tokenReward + ' Token（同款已有 ' + res.sameDealCount + ' 位确认）');
      }
      await loadFeed(true);
    } catch (e) {
      msg.textContent = (e && e.message) || '发布失败';
      msg.className = 'cmsg err';
    } finally {
      btn.disabled = false;
    }
  });

  // ---- Init ----
  async function init() {
    if (window.Shell) window.Shell.tabbar('community');
    if (window.I18N) window.I18N.apply(document);
    renderChannels();
    await refreshNickname();
    await loadFeed(true);

    // If arriving from Receipt Confirm page with ?draft=1, auto-open composer with draft
    const sp = new URLSearchParams(location.search);
    if (sp.get('draft') === '1') {
      const draft = CC.loadForumDraft();
      if (draft) openComposer(draft);
    }
  }

  window.addEventListener('cloud-ready', () => { refreshNickname(); });
  window.addEventListener('langchange', () => {
    if (window.I18N) window.I18N.apply(document);
    if (window.Shell) window.Shell.tabbar('community');
    renderChannels();
    renderFeedList();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
