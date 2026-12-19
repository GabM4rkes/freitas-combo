const $ = (id) => document.getElementById(id);
const state = { serviceId: null, date: null, time: null };
const money = (v) => 'R$ ' + v.toFixed(2).replace('.', ',');
const fmtDate = (d) => d.split('-').reverse().join('/');

async function init() {
  const info = await (await fetch('/api/info')).json();
  $('statusLabel').textContent = info.status.label;
  $('dot').className = 'dot' + (info.status.open ? ' on' : '');

  $('services').innerHTML = info.services.map(s => `
    <div class="service" data-id="${s.id}">
      <div><strong>${s.name}</strong><div class="small">${s.durationMin} min</div></div>
      <div class="price">${money(s.price)}</div>
    </div>`).join('');
  document.querySelectorAll('.service').forEach(el => el.onclick = () => {
    document.querySelectorAll('.service').forEach(x => x.classList.remove('sel'));
    el.classList.add('sel'); state.serviceId = el.dataset.id; validate();
  });

  const names = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const base = new Date(info.today + 'T12:00:00');
  let html = '';
  for (let i = 0; i < 14; i++) {
    const d = new Date(base); d.setDate(base.getDate() + i);
    const iso = d.toISOString().slice(0, 10);
    html += `<button class="day" data-date="${iso}"><small>${i === 0 ? 'hoje' : names[d.getDay()]}</small><strong>${d.getDate()}/${d.getMonth() + 1}</strong></button>`;
  }
  $('days').innerHTML = html;
  document.querySelectorAll('.day').forEach(el => el.onclick = () => selectDay(el));
  const firstOpen = [...document.querySelectorAll('.day')].find(el =>
    new Date(el.dataset.date + 'T12:00:00').getDay() !== 0);
  if (firstOpen) selectDay(firstOpen);
}

async function selectDay(el) {
  document.querySelectorAll('.day').forEach(x => x.classList.remove('sel'));
  el.classList.add('sel');
  state.date = el.dataset.date; state.time = null; validate();
  const data = await (await fetch('/api/slots?date=' + state.date)).json();
  if (data.closed) {
    $('slots').innerHTML = '';
    $('slotsNote').textContent = 'Fechado nesse dia. Escolha outro dia acima.';
    return;
  }
  $('slotsNote').textContent = 'Horários riscados já estão reservados ou já passaram.';
  $('slots').innerHTML = data.slots.map(s =>
    `<button class="slot" data-time="${s.time}" ${s.available ? '' : 'disabled'}>${s.time}</button>`).join('');
  document.querySelectorAll('.slot:not(:disabled)').forEach(b => b.onclick = () => {
    document.querySelectorAll('.slot').forEach(x => x.classList.remove('sel'));
    b.classList.add('sel'); state.time = b.dataset.time; validate();
  });
}

function validate() {
  $('submit').disabled = !(state.serviceId && state.date && state.time &&
    $('name').value.trim().length >= 2 && $('phone').value.replace(/\D/g, '').length >= 10);
}
$('name').oninput = validate; $('phone').oninput = validate;

$('submit').onclick = async () => {
  $('submit').disabled = true;
  const res = await fetch('/api/appointments', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serviceId: state.serviceId, date: state.date, time: state.time,
      name: $('name').value.trim(), phone: $('phone').value.trim() }),
  });
  const data = await res.json();
  const msg = $('msg');
  if (!res.ok) {
    msg.className = 'msg err'; msg.textContent = data.error || 'Erro ao pedir. Tente de novo.';
    validate(); return;
  }
  msg.className = 'msg ok';
  msg.innerHTML = `Pedido enviado! ✅<br><strong>${data.serviceName}</strong> · ${fmtDate(data.date)} às ${data.time}<br>
    Guarde seu código: <span class="code">${data.code}</span><br>
    <span class="small">O horário ficou reservado pra você. A barbearia confirma em seguida —
    consulte o status pelo código aqui embaixo.</span>`;
  const dayEl = document.querySelector(`.day[data-date="${state.date}"]`);
  if (dayEl) selectDay(dayEl);
};

const STATUS_LABEL = { pending: '⏳ Aguardando confirmação da barbearia', confirmed: '✅ Confirmado! Te esperamos.',
  rejected: '❌ Não deu nesse horário — escolha outro, por favor.', cancelled: '❌ Cancelado.',
  expired: '⌛ Pedido expirou sem confirmação — peça de novo.' };
$('checkCode').onclick = async () => {
  const code = $('codeInput').value.trim().toUpperCase();
  const msg = $('codeMsg');
  if (!code) return;
  const res = await fetch('/api/appointments/' + encodeURIComponent(code));
  const data = await res.json();
  if (!res.ok) { msg.className = 'msg err'; msg.textContent = data.error; return; }
  msg.className = 'msg ok';
  msg.innerHTML = `<strong>${data.serviceName}</strong> · ${fmtDate(data.date)} às ${data.time}<br>${STATUS_LABEL[data.status] || data.status}`;
};

init();
