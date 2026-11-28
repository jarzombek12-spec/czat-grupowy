/* Prosty edytor obrazów oparty na elemencie <canvas> (bez zewnętrznych bibliotek). */
(function () {
  'use strict';
  const MAX_DIM = 2048;
  const $ = (id) => document.getElementById(id);
  const root = $('editor'), canvas = $('edCanvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  const cropBox = $('cropBox');
  let tool = 'brush', history = [], original = null, cfg = null, objectUrl = null;
  let drawing = false, last = null, cropStart = null, cropRect = null;

  const snapshot = () => ctx.getImageData(0, 0, canvas.width, canvas.height);
  const restore = (img) => { canvas.width = img.width; canvas.height = img.height; ctx.putImageData(img, 0, 0); };
  const pushHistory = () => { history.push(snapshot()); if (history.length > 25) history.shift(); };
  const toast = (m, err) => window.showToast && window.showToast(m, err);

  function pos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height };
  }

  function setTool(t) {
    tool = t;
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
    ['brush', 'text', 'crop', 'rotate', 'filters'].forEach((n) => $('opts-' + n).classList.toggle('hidden', n !== t));
    canvas.style.cursor = t === 'brush' ? 'crosshair' : t === 'text' ? 'text' : t === 'crop' ? 'crosshair' : 'default';
    clearCrop(); resetPreview();
  }

  function resetPreview() { $('fBright').value = 0; $('fContrast').value = 0; canvas.style.filter = ''; }
  function clearCrop() { cropRect = null; cropBox.classList.add('hidden'); $('cropApply').disabled = true; }

  /* ---- Rysowanie ---- */
  canvas.addEventListener('pointerdown', (e) => {
    const p = pos(e);
    if (tool === 'brush') {
      pushHistory(); drawing = true; last = p; canvas.setPointerCapture(e.pointerId);
      stroke(p, p);
    } else if (tool === 'text') {
      const txt = $('textValue').value;
      if (!txt) return;
      pushHistory();
      const size = Number($('textSize').value);
      ctx.save();
      ctx.font = `bold ${size}px system-ui, "Segoe UI", Arial, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(2, size / 8);
      ctx.strokeStyle = 'rgba(0,0,0,.65)'; ctx.strokeText(txt, p.x, p.y);
      ctx.fillStyle = $('textColor').value; ctx.fillText(txt, p.x, p.y);
      ctx.restore();
    } else if (tool === 'crop') {
      cropStart = p; cropRect = null; canvas.setPointerCapture(e.pointerId);
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pos(e);
    if (drawing) { stroke(last, p); last = p; }
    else if (cropStart) {
      const x = Math.max(0, Math.min(cropStart.x, p.x)), y = Math.max(0, Math.min(cropStart.y, p.y));
      const x2 = Math.min(canvas.width, Math.max(cropStart.x, p.x)), y2 = Math.min(canvas.height, Math.max(cropStart.y, p.y));
      cropRect = { x: Math.round(x), y: Math.round(y), w: Math.round(x2 - x), h: Math.round(y2 - y) };
      showCrop();
    }
  });
  const end = () => { drawing = false; cropStart = null; if (cropRect && (cropRect.w < 4 || cropRect.h < 4)) clearCrop(); else if (cropRect) $('cropApply').disabled = false; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  function stroke(a, b) {
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineWidth = Number($('brushSize').value) * canvas.width / 800 + 1;
    ctx.strokeStyle = $('eraser').checked ? '#ffffff' : $('brushColor').value;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x + 0.01, b.y + 0.01); ctx.stroke();
    ctx.restore();
  }

  function showCrop() {
    const r = canvas.getBoundingClientRect(), wr = $('edWrap').getBoundingClientRect();
    const k = r.width / canvas.width;
    cropBox.style.left = (r.left - wr.left + cropRect.x * k) + 'px';
    cropBox.style.top = (r.top - wr.top + cropRect.y * k) + 'px';
    cropBox.style.width = cropRect.w * k + 'px';
    cropBox.style.height = cropRect.h * k + 'px';
    cropBox.classList.remove('hidden');
  }

  $('cropApply').onclick = () => {
    if (!cropRect) return;
    pushHistory();
    const img = ctx.getImageData(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
    canvas.width = cropRect.w; canvas.height = cropRect.h; ctx.putImageData(img, 0, 0);
    clearCrop();
  };

  /* ---- Obracanie ---- */
  function rotate(deg) {
    pushHistory();
    const tmp = document.createElement('canvas'); tmp.width = canvas.width; tmp.height = canvas.height;
    tmp.getContext('2d').drawImage(canvas, 0, 0);
    const w = canvas.width, h = canvas.height;
    canvas.width = h; canvas.height = w;
    ctx.save(); ctx.translate(h / 2, w / 2); ctx.rotate(deg * Math.PI / 180); ctx.drawImage(tmp, -w / 2, -h / 2); ctx.restore();
  }
  $('rotL').onclick = () => rotate(-90);
  $('rotR').onclick = () => rotate(90);
  $('flipH').onclick = () => {
    pushHistory();
    const tmp = document.createElement('canvas'); tmp.width = canvas.width; tmp.height = canvas.height;
    tmp.getContext('2d').drawImage(canvas, 0, 0);
    ctx.save(); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.translate(canvas.width, 0); ctx.scale(-1, 1); ctx.drawImage(tmp, 0, 0); ctx.restore();
  };

  /* ---- Filtry (operacje na pikselach – działają we wszystkich przeglądarkach) ---- */
  function pixels(fn) {
    pushHistory();
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height), d = img.data;
    for (let i = 0; i < d.length; i += 4) fn(d, i);
    ctx.putImageData(img, 0, 0);
  }
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  $('fGray').onclick = () => pixels((d, i) => { const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; d[i] = d[i + 1] = d[i + 2] = g; });
  $('fSepia').onclick = () => pixels((d, i) => {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    d[i] = clamp(0.393 * r + 0.769 * g + 0.189 * b); d[i + 1] = clamp(0.349 * r + 0.686 * g + 0.168 * b); d[i + 2] = clamp(0.272 * r + 0.534 * g + 0.131 * b);
  });
  $('fInvert').onclick = () => pixels((d, i) => { d[i] = 255 - d[i]; d[i + 1] = 255 - d[i + 1]; d[i + 2] = 255 - d[i + 2]; });
  function previewBC() {
    const b = Number($('fBright').value), c = Number($('fContrast').value);
    canvas.style.filter = `brightness(${1 + b / 100}) contrast(${1 + c / 100})`;
  }
  $('fBright').oninput = previewBC; $('fContrast').oninput = previewBC;
  $('fApply').onclick = () => {
    const b = Number($('fBright').value) * 2.55, c = Number($('fContrast').value) * 2.55;
    if (!b && !c) return;
    const f = (259 * (c + 255)) / (255 * (259 - c));
    pixels((d, i) => { for (let k = 0; k < 3; k++) d[i + k] = clamp(f * (d[i + k] - 128) + 128 + b); });
    resetPreview();
  };

  /* ---- Cofanie / reset ---- */
  $('edUndo').onclick = () => { const s = history.pop(); if (s) { restore(s); clearCrop(); resetPreview(); } };
  $('edReset').onclick = () => { if (original) { pushHistory(); restore(original); clearCrop(); resetPreview(); } };

  document.querySelectorAll('.tab').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));

  /* ---- Otwieranie / zamykanie ---- */
  function close() {
    root.classList.add('hidden');
    if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
    history = []; original = null; cfg = null;
    document.removeEventListener('keydown', onKey);
  }
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  $('edCancel').onclick = close;

  function exportBlob(maxBytes) {
    return new Promise((resolve) => {
      canvas.toBlob((png) => {
        if (png && (!maxBytes || png.size <= maxBytes)) return resolve(png);
        const tmp = document.createElement('canvas'); tmp.width = canvas.width; tmp.height = canvas.height;
        const t = tmp.getContext('2d'); t.fillStyle = '#fff'; t.fillRect(0, 0, tmp.width, tmp.height); t.drawImage(canvas, 0, 0);
        tmp.toBlob((jpg) => resolve(jpg), 'image/jpeg', 0.85);
      }, 'image/png');
    });
  }

  /**
   * opts: { source: Blob|string(URL), maxBytes, actions: [{ label, primary, run(blob) -> Promise }] }
   */
  function open(opts) {
    cfg = opts;
    const src = typeof opts.source === 'string' ? opts.source : (objectUrl = URL.createObjectURL(opts.source));
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, MAX_DIM / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      original = snapshot(); history = [];
      setTool('brush');
      const box = $('edActions'); box.innerHTML = '';
      opts.actions.forEach((a) => {
        const btn = document.createElement('button');
        btn.className = 'btn' + (a.primary ? ' primary' : ''); btn.textContent = a.label;
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            const blob = await exportBlob(opts.maxBytes);
            if (!blob) throw new Error('Nie udało się zapisać obrazu.');
            await a.run(blob);
            close();
          } catch (err) { toast(err.message || 'Wystąpił błąd.', true); }
          btn.disabled = false;
        };
        box.appendChild(btn);
      });
      root.classList.remove('hidden');
      document.addEventListener('keydown', onKey);
    };
    img.onerror = () => toast('Nie udało się wczytać obrazu.', true);
    img.src = src;
  }

  window.ImageEditor = { open };
})();
