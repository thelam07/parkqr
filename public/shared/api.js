// Thư viện dùng chung cho 3 trang. Dùng: <script src="/socket.io/socket.io.js"></script><script src="/shared/api.js"></script>
// rồi: const A = PQ.client('student' | 'staff');
window.PQ = (() => {
  const p2 = n => String(n).padStart(2, '0');
  const fmt = {
    money: n => (+n || 0).toLocaleString('vi-VN') + 'đ',
    time: t => { const d = new Date(t); return p2(d.getHours()) + ':' + p2(d.getMinutes()); },
    date: t => { const d = new Date(t); return p2(d.getDate()) + '/' + p2(d.getMonth() + 1); },
    dur: ms => { const m = Math.max(1, Math.round(ms / 6e4)); return m < 60 ? m + ' phút' : Math.floor(m / 60) + ' giờ ' + p2(m % 60) + ' phút'; },
    pay: p => ({ wallet: 'Ví ParkQR', pass: 'Vé tháng', cash: 'Tiền mặt' }[p] || p || ''),
  };
  // escape mọi dữ liệu từ máy chủ trước khi ghép vào HTML
  // tên khu: Tầng 1/2/3, Bãi thư viện (lấy từ /api/zones, có sẵn mặc định)
  const ZN = { T1: 'Tầng 1', T2: 'Tầng 2', T3: 'Tầng 3', TV: 'Bãi thư viện' };
  fetch('/api/zones').then(r => r.json()).then(zs => zs.forEach(z => { ZN[z.id] = z.name; })).catch(() => {});
  const zn = id => ZN[id] || ('Khu ' + id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function client(role) {
    const KEY = 'parkqr-token-' + role;
    let token = null;
    try { token = localStorage.getItem(KEY); } catch {}
    const listeners = [];
    async function api(method, path, body) {
      const r = await fetch(path, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      let data = {};
      try { data = await r.json(); } catch {}
      if (r.status === 401 && path !== '/api/login' && path !== '/api/staff/login') { setToken(null); listeners.forEach(f => f()); }
      if (!r.ok) { const e = new Error(data.message || 'Lỗi ' + r.status); e.code = data.error; e.data = data; e.status = r.status; throw e; }
      return data;
    }
    function setToken(t) { token = t; try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch {} }
    let sock = null;
    function socket() {   // kết nối realtime (tự gửi token); gọi lại sau khi đăng nhập
      if (sock) sock.disconnect();
      sock = io({ auth: { token } });
      return sock;
    }
    return {
      api, socket, get token() { return token; }, setToken,
      onLogout: f => listeners.push(f),
      async login(id, password) { const r = await api('POST', '/api/login', { id, password }); setToken(r.token); return r; },
      async staffLogin(pin) { const r = await api('POST', '/api/staff/login', { pin }); setToken(r.token); return r; },
      logout() { setToken(null); sock?.disconnect(); listeners.forEach(f => f()); },
      photo: name => name ? `/api/photos/${encodeURIComponent(name)}?token=${encodeURIComponent(token)}` : '',
    };
  }
  // mức chỗ trống dùng chung: hết chỗ = đỏ, còn dưới 10% = cam
  const lvl = z => z.free <= 0 ? 'bad' : z.free < (z.cap || 0) * 0.1 ? 'warn' : 'ok';
  return { client, fmt, esc, zn, lvl };
})();
