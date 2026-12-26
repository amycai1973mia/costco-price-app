// Mini Cost v3 Receipt Member-Number Auto-Masker
// Automatically redacts Costco membership numbers from receipt text and Canvas screenshots before forum sharing.
(function (root) {
  'use strict';

  // Costco Canada receipts print 11-12 digit member numbers (e.g. "Member 111812345678", "Membership #1119...", or standalone 11-13 digits)
  const LABELED_MEMBER_RE = /(?:Member(?:ship)?\s*#?\s*[:\-]?\s*|会员号\s*[:：#]?\s*)(\d[\d\s\-]{7,16}\d)/gi;
  const STANDALONE_MEMBER_RE = /(?<![\/\d])(11[1-9]\d{8,10}|\d{11,13})(?!\d)/g;

  function maskMemberText(text) {
    let s = String(text || '');
    s = s.replace(LABELED_MEMBER_RE, (m, num) => m.replace(num, '***会员号已打码***'));
    s = s.replace(STANDALONE_MEMBER_RE, '***会员号已打码***');
    return s;
  }

  function detectMemberLines(rawText) {
    const lines = String(rawText || '').split(/\r?\n/);
    const hits = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      LABELED_MEMBER_RE.lastIndex = 0;
      STANDALONE_MEMBER_RE.lastIndex = 0;
      const m1 = LABELED_MEMBER_RE.exec(line);
      const m2 = !m1 ? STANDALONE_MEMBER_RE.exec(line) : null;
      if (m1 || m2) {
        hits.push({
          lineIndex: i,
          totalLines: lines.length,
          matched: (m1 && m1[1]) || (m2 && m2[1]) || '',
          maskedLine: maskMemberText(line)
        });
      }
    }
    return hits;
  }

  function computeMaskRects(width, height, options) {
    const w = Math.max(1, Number(width) || 1);
    const h = Math.max(1, Number(height) || 1);
    const opts = options || {};
    const rects = [];

    // 1. Exact OCR bounding boxes if supplied
    if (Array.isArray(opts.ocrBoxes) && opts.ocrBoxes.length) {
      for (const box of opts.ocrBoxes) {
        const txt = String((box && box.text) || '');
        LABELED_MEMBER_RE.lastIndex = 0;
        STANDALONE_MEMBER_RE.lastIndex = 0;
        if (LABELED_MEMBER_RE.test(txt) || STANDALONE_MEMBER_RE.test(txt)) {
          const b = box.bbox || box;
          const padX = Math.max(6, Math.round(w * 0.015));
          const padY = Math.max(4, Math.round(h * 0.01));
          const x = Math.max(0, Math.floor((b.x0 ?? b.x ?? 0) - padX));
          const y = Math.max(0, Math.floor((b.y0 ?? b.y ?? 0) - padY));
          const rw = Math.min(w - x, Math.ceil(((b.x1 ?? (x + (b.w || 0))) - (b.x0 ?? b.x ?? 0)) + padX * 2));
          const rh = Math.min(h - y, Math.ceil(((b.y1 ?? (y + (b.h || 0))) - (b.y0 ?? b.y ?? 0)) + padY * 2));
          if (rw > 4 && rh > 4) rects.push({ x, y, w: rw, h: rh, reason: 'ocr_box' });
        }
      }
    }

    // 2. Proportional line-based rects if raw OCR text is supplied
    if (!rects.length && opts.rawText) {
      const hits = detectMemberLines(opts.rawText);
      for (const hit of hits) {
        const ratio = (hit.lineIndex + 0.5) / Math.max(1, hit.totalLines);
        const rh = Math.max(26, Math.round(h * 0.06));
        const y = Math.max(0, Math.min(h - rh, Math.round(ratio * h - rh / 2)));
        rects.push({ x: Math.round(w * 0.04), y, w: Math.round(w * 0.92), h: rh, reason: 'ocr_line' });
      }
    }

    // 3. Fallback standard Costco Canada member-number header & footer barcode strips
    // (Always protects member number even on raw screenshots with no OCR metadata)
    const hasExactBoxes = rects.some(r => r.reason === 'ocr_box');
    if (!hasExactBoxes || opts.alwaysMaskHeaderStrip) {
      rects.push({
        x: Math.round(w * 0.04),
        y: Math.round(h * 0.11),
        w: Math.round(w * 0.92),
        h: Math.max(28, Math.round(h * 0.11)),
        reason: 'header_member_strip'
      });
      if (opts.maskFooter !== false) {
        rects.push({
          x: Math.round(w * 0.04),
          y: Math.round(h * 0.88),
          w: Math.round(w * 0.92),
          h: Math.max(24, Math.round(h * 0.08)),
          reason: 'footer_barcode_strip'
        });
      }
    }
    return rects;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      if (typeof Image === 'undefined') { reject(new Error('Image API unavailable')); return; }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('图片加载失败'));
      img.src = src;
    });
  }

  async function maskReceiptImage(imageSource, options) {
    const opts = options || {};
    let srcUrl = imageSource;
    let revoke = false;
    if (typeof Blob !== 'undefined' && imageSource instanceof Blob) {
      srcUrl = URL.createObjectURL(imageSource);
      revoke = true;
    }
    try {
      const img = await loadImage(srcUrl);
      const maxW = opts.maxWidth || 900;
      const scale = img.naturalWidth > maxW ? (maxW / img.naturalWidth) : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);

      // Scale OCR boxes if image was resized
      const scaledOpts = { ...opts };
      if (Array.isArray(opts.ocrBoxes) && scale !== 1) {
        scaledOpts.ocrBoxes = opts.ocrBoxes.map(b => {
          const bb = b.bbox || b;
          return {
            text: b.text,
            bbox: {
              x0: (bb.x0 ?? bb.x ?? 0) * scale,
              y0: (bb.y0 ?? bb.y ?? 0) * scale,
              x1: (bb.x1 ?? ((bb.x || 0) + (bb.w || 0))) * scale,
              y1: (bb.y1 ?? ((bb.y || 0) + (bb.h || 0))) * scale
            }
          };
        });
      }

      const rects = computeMaskRects(w, h, scaledOpts);
      for (const r of rects) {
        ctx.save();
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(r.x + 1, r.y + 1, Math.max(0, r.w - 2), Math.max(0, r.h - 2));
        const fontSize = Math.max(12, Math.min(20, Math.round(r.h * 0.45)));
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold ' + fontSize + 'px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🔒 会员号已自动打码', r.x + r.w / 2, r.y + r.h / 2);
        ctx.restore();
      }

      const dataUrl = canvas.toDataURL('image/jpeg', opts.quality || 0.82);
      return {
        dataUrl,
        width: w,
        height: h,
        rects,
        maskedCount: rects.length,
        detectedMembers: opts.rawText ? detectMemberLines(opts.rawText) : []
      };
    } finally {
      if (revoke && typeof URL !== 'undefined') URL.revokeObjectURL(srcUrl);
    }
  }

  const api = {
    maskMemberText,
    detectMemberLines,
    computeMaskRects,
    maskReceiptImage
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ReceiptMask = api;
})(typeof window !== 'undefined' ? window : globalThis);
