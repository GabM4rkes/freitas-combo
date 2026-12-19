const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem('ownerToken') || '';
const fmtDate = (d) => d.split('-').reverse().join('/');
const TAG = { pending: 'pendente', confirmed: 'confirmado', rejected: 'recusado', cancelled: 'cancelado', expired: 'expirado' };

function waLink(a) {
  const phone = a.phone.startsWith('55') ? a.phone : '55' + a.phone;
  const text = a.status === 'confirmed'
    ? `Oi ${a.name}! Seu horário na Freitas Barber Shop tá confirmado: ${a.serviceName}, ${fmtDate(a.date)} às ${a.time}. Te esperamos! ✂️`
    : `Oi ${a.name}! Infelizmente não conseguimos te atender ${fmtDate(a.date)} às ${a.time} (${a.serviceName}). Consegue escolher outro horário na nossa página?`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

function render(a, actions) {
  return `<div class="appt">
    <strong>${a.serviceName}</strong> · ${fmtDate(a.date)} às ${a.time}
    <span class="tag ${a.status}">${TAG[a.status] || a.status}</span><br>
    <span class="small">${a.name} · ${a.phone} · código ${a.code}</span>
    ${actions ? `<div class="row" style="margin-top:10px">
      <button class="btn" onclick="decide('${a.id}','confirmed')">Confirmar</button>
      <button class="btn ghost" onclick="decide('${a.id}','rejected')">Recusar</button>
    </div>` : ''}
    ${(a.status === 'confirmed' || a.status === 'rejected')
      ? `<a class="btn green" style="margin-top:10px" target="_blank" rel="noopener" href="${waLink(a)}">Avisar ${a.name.split(' ')[0]} no WhatsApp</a>` : ''}
    ${a.status === 'confirmed'
      ? `<button class="btn ghost" style="margin-top:8px" onclick="decide('${a.id}','cancelled')">Cancelar horário</button>` : ''}
  </div>`;
}

async function load() {
  const res = await fetch('/api/owner/appointments', { headers: { 'x-owner-token': token } });
  if (!res.ok) { $('panel').style.display = 'none'; $('loginCard').style.display = 'block'; return; }
  const { appointments, today } = await res.json();
  $('loginCard').style.display = 'none'; $('panel').style.display = 'block';
  const pending = appointments.filter(a => a.status === 'pending');
  const confirmed = appointments.filter(a => a.status === 'confirmed' && a.date >= today);
  const history = appointments.filter(a => !['pending'].includes(a.status) &&
    !(a.status === 'confirmed' && a.date >= today)).reverse();
  $('pending').innerHTML = pending.length ? pending.map(a => render(a, true)).join('') : '<p class="small">Nenhum pedido aguardando. 👌</p>';
  $('confirmed').innerHTML = confirmed.length ? confirmed.map(a => render(a, false)).join('') : '<p class="small">Nenhum horário confirmado ainda.</p>';
  $('history').innerHTML = history.length ? history.slice(0, 30).map(a => render(a, false)).join('') : '<p class="small">Sem histórico.</p>';
}

window.decide = async (id, decision) => {
  const res = await fetch(`/api/owner/appointments/${id}/decide`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-owner-token': token },
    body: JSON.stringify({ decision }),
  });
  if (!res.ok) alert((await res.json()).error || 'Erro');
  load();
};

$('loginBtn').onclick = async () => {
  const res = await fetch('/api/owner/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: $('pin').value.trim() }),
  });
  const data = await res.json();
  if (!res.ok) { const m = $('loginMsg'); m.className = 'msg err'; m.textContent = data.error; return; }
  token = data.token; sessionStorage.setItem('ownerToken', token); load();
};
$('pin').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('loginBtn').click(); });

if (token) load();
setInterval(() => { if (token && $('panel').style.display !== 'none') load(); }, 30000);
