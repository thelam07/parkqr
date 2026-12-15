// Trạm cổng: quét QR sinh viên ở cổng VÀO / RA. Không framework.
(() => {
  const A = PQ.client('staff'), F = PQ.fmt, esc = PQ.esc;
  const $ = s => document.querySelector(s), $$ = s => document.querySelectorAll(s);
  const MODE_KEY = 'parkqr-gate-mode', CAM_KEY = 'parkqr-gate-cam';
  const DEDUPE_MS = 4000, OK_MS = 4000, ERR_MS = 6000;

  let mode = localStorage.getItem(MODE_KEY);      // 'in' | 'out' | null
  let scanner = null, fileScanner = null, camOn = false;
  let busy = false, last = { code: '', t: 0 };
  let state = 'wait', ctx = null, timer = null;   // ctx: dữ liệu màn hiện tại (đối chiếu / thiếu tiền)
  let events = [], sock = null;

  /* ---------- màn hình ---------- */
  function show(id) { for (const s of ['login', 'pick', 'main']) $('#' + s).hidden = s !== id; }
  async function boot() {
    if (!A.token) return showLogin();
    if (!mode) return show('pick');
    show('main'); setMode(mode);
    startRealtime(); startCam();
  }
  function showLogin() {
    stopCam(); sock?.disconnect(); sock = null;
    show('login'); $('#pin').value = ''; $('#pin').focus();
  }
  A.onLogout(showLogin);

  $('#loginForm').onsubmit = async e => {
    e.preventDefault();
    $('#loginErr').textContent = '';
    try { await A.staffLogin($('#pin').value.trim()); boot(); }
    catch (err) { $('#loginErr').textContent = err.message; $('#pin').select(); }
  };
  $('#logout').onclick = () => A.logout();
  for (const b of $$('[data-mode]')) b.onclick = () => {
    const first = !mode;
    setMode(b.dataset.mode);
    if (first) boot();
  };

  function setMode(m) {
    mode = m; localStorage.setItem(MODE_KEY, m);
    for (const b of $$('.mode')) b.classList.toggle('on', b.dataset.mode === m);
    document.title = (m === 'in' ? 'Cổng VÀO' : 'Cổng RA') + ' · PTIT ParkQR';
    reset();
  }

  /* ---------- bảng trạng thái ---------- */
  const panel = $('#panel');
  function render(cls, html, autoMs) {
    clearTimeout(timer);
    panel.className = 'panel ' + cls; panel.innerHTML = html;
    $('.cam-box').classList.toggle('ok', cls === 'ok');
    $('.cam-box').classList.toggle('bad', cls === 'bad' || cls === 'warn');
    if (autoMs) timer = setTimeout(reset, autoMs);
  }
  function reset() {
    state = 'wait'; ctx = null; busy = false;
    render('wait', `<div class="icon"></div>
      <p class="big">${mode === 'out' ? 'CỔNG RA' : 'CỔNG VÀO'}</p>
      <p class="mid">Đưa mã QR trên điện thoại vào khung camera</p>
      <p class="tip keys">Phím tắt: <kbd>Enter</kbd> xác nhận · <kbd>Esc</kbd> huỷ</p>`);
  }
  const plate = p => `<span class="plate">${esc(p)}</span>`;
  const ERR_TITLE = { EXPIRED: 'MÃ HẾT HẠN', INVALID: 'MÃ KHÔNG HỢP LỆ', ALREADY_INSIDE: 'XE ĐANG TRONG BÃI', FULL: 'BÃI ĐÃ ĐẦY',
    NOT_INSIDE: 'KHÔNG CÓ XE TRONG BÃI', ALREADY_OUT: 'ĐÃ RA RỒI', NO_SESSION: 'KHÔNG THẤY LƯỢT GỬI' };
  const ERR_TIP = { EXPIRED: 'Nhờ sinh viên mở lại app để mã tự làm mới.', INVALID: 'Chỉ chấp nhận mã từ app PTIT ParkQR.',
    ALREADY_INSIDE: 'Kiểm tra lượt gửi trước đó ở trang quản lý.', FULL: 'Hướng dẫn sinh viên sang bãi khác.',
    NOT_INSIDE: 'Xe này chưa quét vào – liên hệ quản lý.' };
  function showError(err) {
    beep(false);
    const warn = ['EXPIRED', 'ALREADY_INSIDE', 'FULL', 'NOT_INSIDE'].includes(err.code);
    state = 'result';
    render(warn ? 'warn' : 'bad', `<p class="big">${esc(ERR_TITLE[err.code] || 'LỖI')}</p>
      <p class="msg">${esc(err.message)}</p>
      ${ERR_TIP[err.code] ? `<p class="tip">${esc(ERR_TIP[err.code])}</p>` : ''}`, ERR_MS);
  }

  /* ---------- xử lý mã ---------- */
  async function onCode(code) {
    code = String(code || '').trim();
    if (!code) return;
    // chống quét trùng: cùng mã còn trong khung thì gia hạn thêm 4 s
    if (code === last.code && Date.now() - last.t < DEDUPE_MS) { last.t = Date.now(); return; }
    if (busy || state === 'check' || state === 'insuff') return;             // đang xử lý / chờ bảo vệ
    last = { code, t: Date.now() };
    busy = true;
    const photo = grab();   // chụp ngay lúc đọc được mã
    render('wait', `<p class="big">Đang kiểm tra…</p>`);
    try {
      if (mode === 'in') await doIn(code, photo);
      else await doOut(code);
    } catch (err) {
      if (err.status === 401) return;
      if (err.code === 'INSUFFICIENT' && mode === 'out') await showInsufficient(err.data.student);
      else showError(err);
    } finally { busy = false; }
  }

  async function doIn(code, photo) {
    const r = await A.api('POST', '/api/gate/in', { code, photo });
    beep(true); state = 'result';
    render('ok', `<p class="big">MỜI VÀO</p>
      <p class="mid hint-g">Gợi ý: ${esc(PQ.zn(r.zone))} còn nhiều chỗ nhất <small>(không bắt buộc)</small></p>
      <p class="mid">${esc(r.student.name)}</p>
      <div class="row">${plate(r.student.plate)} <span>MSV ${esc(r.student.id)}</span> <span>Vào lúc ${F.time(r.tIn)}</span></div>`, OK_MS);
  }

  async function doOut(code) {
    const r = await A.api('POST', '/api/gate/out', { code });
    beep(true); state = 'check'; ctx = r;
    renderCheck(r, r.pay === 'pass'
      ? `<span class="pay pass">Vé tháng (miễn phí)</span>`
      : `<span class="pay">Ví −${F.money(r.fee)}</span> <small>(còn ${F.money(r.student.balance)})</small>`,
      `<div class="acts">
        <button class="btn go" data-act="confirm">Cho xe ra <kbd>Enter</kbd></button>
        <button class="btn stop" data-act="hold">Không khớp – giữ xe <kbd>Esc</kbd></button>
      </div>`);
  }

  // màn đối chiếu: ảnh lúc vào + thông tin; camera hiện tại ở cột trái
  function renderCheck(r, payHtml, actsHtml, cls = 'check', head = 'Đối chiếu xe trước khi cho ra') {
    const s = r.student;
    render(cls, `<div class="check-head"><h2>${esc(head)}</h2><span>Lượt #${esc(r.sessionId)}</span></div>
      <div class="check-body">
        ${r.photoIn ? `<figure class="photo" style="margin:0"><img src="${esc(A.photo(r.photoIn))}" alt="Ảnh xe lúc vào"><figcaption>Lúc vào ${F.time(r.tIn)}</figcaption></figure>`
                    : `<div class="photo none">Không có ảnh lúc vào</div>`}
        <dl class="info">
          <dt>Họ tên</dt><dd class="name">${esc(s.name)}</dd>
          <dt>MSV</dt><dd>${esc(s.id)}</dd>
          <dt>Biển số</dt><dd>${plate(s.plate)}</dd>
          <dt>Khu gợi ý</dt><dd>${esc(PQ.zn(r.zone))}</dd>
          <dt>Giờ vào</dt><dd>${F.time(r.tIn)} · ${F.date(r.tIn)}</dd>
          <dt>Đã gửi</dt><dd>${F.dur(Date.now() - r.tIn)}</dd>
          <dt>Thanh toán</dt><dd>${payHtml}</dd>
        </dl>
      </div>${actsHtml}`);
  }

  // Ví không đủ: tìm lượt gửi đang mở để thu tiền mặt
  async function showInsufficient(s) {
    beep(false);
    let ses = null;
    try { ses = (await A.api('GET', '/api/admin/inside')).find(x => x.studentId === s.id); } catch {}
    if (!ses) {   // dự phòng: tìm theo MSV
      try { const f = (await A.api('GET', '/api/admin/find?q=' + encodeURIComponent(s.id))).find(x => x.id === s.id);
        if (f?.inside) ses = { sessionId: f.inside.sessionId, zone: f.inside.zone, row: f.inside.row, tIn: f.inside.tIn }; } catch {}
    }
    if (!ses) return showError({ code: 'NO_SESSION', message: `Ví ${s.name} không đủ tiền và không tìm thấy lượt gửi.` });
    state = 'insuff'; ctx = { ...ses, student: s };
    renderCheck(ctx, `<b style="color:var(--red)">Ví còn ${F.money(s.balance)} – thiếu ${F.money(s.fee - s.balance)}</b>`,
      `<p class="tip" style="color:var(--ink)">Hướng dẫn SV: mở app ParkQR → <b>Ví</b> → <b>Nạp tiền</b>, rồi quét lại. Hoặc thu tiền mặt.</p>
      <div class="acts">
        <button class="btn go" data-act="cash">Thu tiền mặt ${F.money(s.fee)}</button>
        <button class="btn stop" data-act="cancel">Huỷ <kbd>Esc</kbd></button>
      </div>`, 'check', 'Ví không đủ tiền');
  }

  async function confirmOut(cash) {
    if (busy || !ctx) return;
    busy = true;
    for (const b of panel.querySelectorAll('button')) b.disabled = true;
    try {
      const r = await A.api('POST', '/api/gate/confirm', { sessionId: ctx.sessionId, cash, photo: grab() });
      beep(true); state = 'result';
      const how = r.pay === 'pass' ? 'Vé tháng' : r.pay === 'cash' ? `Đã thu tiền mặt ${F.money(r.fee)}` : `Ví −${F.money(r.fee)} · còn ${F.money(r.student.balance)}`;
      render('ok', `<p class="big">MỜI RA</p>
        <p class="mid">${esc(r.student.name)}</p>
        <div class="row">${plate(r.student.plate)} <span>Gửi ${F.dur(r.tOut - r.tIn)}</span></div>
        <p class="msg">${esc(how)}</p>`, OK_MS);
    } catch (err) {
      if (err.status !== 401) showError(err);
    } finally { busy = false; }
  }

  function hold() {
    if (!ctx) return reset();
    A.api('POST', '/api/gate/hold', { sessionId: ctx.sessionId }).catch(() => {});   // ghi nhật ký cho quản lý
    beep(false); state = 'result';
    render('bad', `<p class="big">GIỮ XE</p>
      <p class="mid">${esc(ctx.student.name)} · ${plate(ctx.student.plate)}</p>
      <p class="msg">Ảnh/biển số không khớp. Kiểm tra thẻ sinh viên và giấy đăng ký xe, báo quản lý nếu cần.</p>
      <p class="tip">Xe vẫn được tính là đang trong bãi.</p>`, 8000);
    ctx = null;
  }

  panel.addEventListener('click', e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'confirm') confirmOut(false);
    else if (act === 'cash') confirmOut(true);
    else if (act === 'hold') hold();
    else if (act === 'cancel') reset();
  });

  document.addEventListener('keydown', e => {
    if ($('#main').hidden || busy) return;
    const t = e.target, typing = t.tagName === 'INPUT' && t.value.trim();   // đang gõ mã thì Enter = gửi mã
    if (e.key === 'Escape') { e.preventDefault(); state === 'check' ? hold() : reset(); }
    else if (e.key === 'Enter' && !typing && t.tagName !== 'BUTTON' && t.tagName !== 'SELECT') {
      if (state === 'check') { e.preventDefault(); confirmOut(false); }
      else if (state === 'result') reset();
    }
  });

  /* ---------- dự phòng: nhập tay & quét ảnh ---------- */
  $('#manual').onsubmit = e => {
    e.preventDefault();
    const c = $('#code').value; $('#code').value = '';
    last.code = '';   // nhập tay thì không chống trùng
    onCode(c);
  };
  $('#file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    fileScanner ??= new Html5Qrcode('qrFile', { verbose: false });
    try { last.code = ''; onCode(await fileScanner.scanFile(f, false)); }
    catch { showError({ code: 'INVALID', message: 'Không đọc được mã QR trong ảnh này.' }); }
  };

  /* ---------- camera ---------- */
  const camMsg = (html) => { $('#camMsg').hidden = !html; $('#camMsg').innerHTML = html || ''; };
  const GUIDE = {
    insecure: `<b>Không dùng được camera</b><p>Trình duyệt chỉ cho dùng webcam trên <b>http://localhost</b> hoặc HTTPS. Mở trang bằng http://localhost:3000/gate/ trên máy gắn webcam.</p>`,
    denied: `<b>Chưa được cấp quyền camera</b><ol><li>Bấm biểu tượng ổ khoá / camera cạnh thanh địa chỉ.</li><li>Chọn <b>Cho phép</b> camera cho trang này.</li><li>Bấm <b>Bật lại camera</b> bên dưới.</li></ol><p>Trong lúc chờ: nhập mã thủ công hoặc dùng “Quét ảnh”.</p>`,
    none: `<b>Không tìm thấy camera</b><p>Cắm webcam (USB) rồi bấm <b>Bật lại camera</b>. Tạm thời nhập mã thủ công hoặc dùng “Quét ảnh”.</p>`,
    busy: `<b>Camera đang bận hoặc lỗi</b><p>Đóng ứng dụng khác đang dùng webcam (Zoom, Meet…), hoặc chọn camera khác rồi bấm <b>Bật lại camera</b>.</p>`,
  };
  async function startCam() {
    await stopCam();
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return camMsg(GUIDE.insecure);
    camMsg(`<b>Đang bật camera…</b>`);
    let cams;
    try { cams = await Html5Qrcode.getCameras(); }
    catch (e) { return camMsg(/NotAllowed|Permission|denied/i.test(String(e?.name || e)) ? GUIDE.denied : /NotFound/i.test(String(e?.name || e)) ? GUIDE.none : GUIDE.busy); }
    if (!cams.length) return camMsg(GUIDE.none);
    const saved = localStorage.getItem(CAM_KEY);
    const id = cams.some(c => c.id === saved) ? saved : cams[0].id;
    $('#camSel').innerHTML = cams.map((c, i) => `<option value="${esc(c.id)}"${c.id === id ? ' selected' : ''}>${esc(c.label || 'Camera ' + (i + 1))}</option>`).join('');
    scanner ??= new Html5Qrcode('reader', { verbose: false, formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE] });
    try {
      await scanner.start(id, { fps: 10, aspectRatio: 1,
        qrbox: (w, h) => { const s = Math.floor(Math.min(w, h) * 0.7); return { width: s, height: s }; } },
        text => onCode(text), () => {});
      camOn = true; camMsg('');
    } catch (e) {
      camMsg(/NotAllowed|Permission/i.test(String(e?.name || e)) ? GUIDE.denied : GUIDE.busy);
    }
  }
  async function stopCam() {
    if (scanner && camOn) { camOn = false; try { await scanner.stop(); } catch {} }
  }
  $('#camSel').onchange = e => { localStorage.setItem(CAM_KEY, e.target.value); startCam(); };
  $('#camRetry').onclick = startCam;

  // chụp 1 khung hình từ video đang chạy → dataURL JPEG (rộng ≤ 640)
  function grab() {
    const v = $('#reader video');
    if (!camOn || !v || !v.videoWidth) return undefined;
    const w = Math.min(640, v.videoWidth), h = Math.round(v.videoHeight * w / v.videoWidth);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(v, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.7);
  }

  /* ---------- âm thanh (tạo AudioContext sau tương tác đầu tiên) ---------- */
  let ac = null;
  const unlock = () => { try { ac ??= new AudioContext(); ac.resume(); } catch {} };
  addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
  function beep(ok) {
    if (!ac) return;
    const notes = ok ? [[880, 0], [1320, 0.09]] : [[220, 0], [180, 0.15]];
    for (const [f, at] of notes) {
      const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + at;
      o.type = ok ? 'sine' : 'square'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(ok ? 0.3 : 0.15, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (ok ? 0.12 : 0.2));
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.25);
    }
  }

  /* ---------- góc màn: đồng hồ, chỗ trống, sự kiện ---------- */
  const tick = () => { const d = new Date(); $('#clock').textContent = d.toLocaleTimeString('vi-VN', { hour12: false }); };
  tick(); setInterval(tick, 1000);

  function renderEvents() {
    $('#events').innerHTML = events.length ? events.map(e =>
      `<li class="lv-${esc(e.level)}"><time>${F.time(e.t)}</time><span>${esc(e.message)}</span></li>`).join('')
      : '<li class="empty">Chưa có sự kiện</li>';
  }
  async function startRealtime() {
    try { events = (await A.api('GET', '/api/admin/events')).slice(0, 5); } catch { events = []; }
    renderEvents();
    sock = A.socket();
    sock.on('zones', zs => { $('#free').textContent = zs.reduce((n, z) => n + z.free, 0); });
    sock.on('event', ev => { events = [ev, ...events].slice(0, 5); renderEvents(); });
  }

  boot();
})();
