// Freitas Barber Shop — sistema de agendamento
// Node + Express, banco em arquivo JSON com escrita atômica.
// Limitação: processo único (um servidor só). Para escalar/migrar, ver README (Postgres/Supabase).
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const OWNER_PIN = process.env.OWNER_PIN || '1234'; // demo — defina OWNER_PIN em produção!
const PENDING_TTL_MS = 2 * 60 * 60 * 1000; // pedido pendente reserva o slot por 2h
const TZ = 'America/Sao_Paulo';

const SHOP = {
  name: 'Freitas Barber Shop',
  address: 'Av. Brasil, 275 — Vila Helena, São Sebastião do Paraíso/MG',
  instagram: 'freitasbarbers',
  whatsapp: '5535998932223',
  whatsappDisplay: '(35) 99893-2223',
};

// Preços de EXEMPLO — ajustar com os valores reais da barbearia.
const SERVICES = [
  { id: 'corte', name: 'Corte', price: 35, durationMin: 30 },
  { id: 'barba', name: 'Barba', price: 25, durationMin: 30 },
  { id: 'corte-barba', name: 'Corte + Barba', price: 55, durationMin: 60 },
  { id: 'pigmentacao', name: 'Pigmentação', price: 20, durationMin: 30 },
  { id: 'sobrancelha', name: 'Sobrancelha', price: 15, durationMin: 30 },
];

// Horários por dia da semana (0=domingo). null = fechado. [abertura, fechamento] em minutos.
const HOURS = {
  0: null,
  1: [14 * 60 + 30, 20 * 60],
  2: [9 * 60, 20 * 60],
  3: [9 * 60, 20 * 60],
  4: [9 * 60, 20 * 60],
  5: [9 * 60, 20 * 60],
  6: [9 * 60, 19 * 60],
};

// ---------- banco JSON com escrita atômica ----------
const DB_PATH = path.join(__dirname, 'data', 'db.json');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
let db = { appointments: [] };
try { db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8')); } catch { /* começa vazio */ }

function save() {
  // Escrita síncrona + rename atômico: em processo único isso funciona como lock,
  // nenhum pedido é gravado pela metade e não há corrida entre requisições.
  const tmp = DB_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_PATH);
}

function expirePending() {
  const now = Date.now();
  let changed = false;
  for (const a of db.appointments) {
    if (a.status === 'pending' && now - a.createdAt > PENDING_TTL_MS) {
      a.status = 'expired'; a.decidedAt = now; changed = true;
    }
  }
  if (changed) save();
}

// ---------- tempo em America/Sao_Paulo ----------
function nowSP() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short',
  }).formatToParts(new Date());
  const get = (t) => parts.find(p => p.type === t).value;
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: parseInt(get('hour')) * 60 + parseInt(get('minute')),
    weekday: weekdayMap[get('weekday')],
  };
}
function weekdayOf(dateStr) {
  return new Date(dateStr + 'T12:00:00Z').getUTCDay();
}
const fmtTime = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

function openStatus() {
  const n = nowSP();
  const h = HOURS[n.weekday];
  if (!h) return { open: false, label: 'Fechado hoje' };
  if (n.minutes >= h[0] && n.minutes < h[1]) return { open: true, label: `Aberto agora · fecha às ${fmtTime(h[1])}` };
  if (n.minutes < h[0]) return { open: false, label: `Fechado · abre hoje às ${fmtTime(h[0])}` };
  return { open: false, label: 'Fechado agora' };
}

function slotsFor(dateStr) {
  const wd = weekdayOf(dateStr);
  const h = HOURS[wd];
  if (!h) return { closed: true, slots: [] };
  expirePending();
  const n = nowSP();
  const taken = new Set(
    db.appointments
      .filter(a => a.date === dateStr && (a.status === 'confirmed' || a.status === 'pending'))
      .map(a => a.time)
  );
  const slots = [];
  for (let m = h[0]; m + 30 <= h[1]; m += 30) {
    const time = fmtTime(m);
    const past = dateStr < n.date || (dateStr === n.date && m <= n.minutes);
    slots.push({ time, available: !past && !taken.has(time) });
  }
  return { closed: false, slots };
}

// ---------- API ----------
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/info', (req, res) => {
  res.json({ shop: SHOP, services: SERVICES, hours: HOURS, status: openStatus(), today: nowSP().date });
});

app.get('/api/slots', (req, res) => {
  const date = String(req.query.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'data inválida' });
  res.json(slotsFor(date));
});

app.post('/api/appointments', (req, res) => {
  const { serviceId, date, time, name, phone } = req.body || {};
  const service = SERVICES.find(s => s.id === serviceId);
  if (!service) return res.status(400).json({ error: 'serviço inválido' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{2}:\d{2}$/.test(time || ''))
    return res.status(400).json({ error: 'data/horário inválidos' });
  if (!name || String(name).trim().length < 2) return res.status(400).json({ error: 'informe seu nome' });
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 13) return res.status(400).json({ error: 'informe um WhatsApp válido com DDD' });

  const { closed, slots } = slotsFor(date);
  if (closed) return res.status(400).json({ error: 'barbearia fechada nesse dia' });
  const slot = slots.find(s => s.time === time);
  if (!slot) return res.status(400).json({ error: 'horário fora do funcionamento' });
  if (!slot.available) return res.status(409).json({ error: 'esse horário acabou de ser reservado, escolha outro' });

  let code;
  do { code = crypto.randomBytes(3).toString('hex').toUpperCase(); }
  while (db.appointments.some(a => a.code === code));

  const appt = {
    id: crypto.randomUUID(), code, serviceId, serviceName: service.name, price: service.price,
    date, time, name: String(name).trim(), phone: digits,
    status: 'pending', createdAt: Date.now(), decidedAt: null,
  };
  db.appointments.push(appt); save();
  res.status(201).json({ code, status: appt.status, serviceName: appt.serviceName, date, time });
});

app.get('/api/appointments/:code', (req, res) => {
  expirePending();
  const a = db.appointments.find(x => x.code === String(req.params.code).toUpperCase());
  if (!a) return res.status(404).json({ error: 'pedido não encontrado' });
  res.json({ code: a.code, status: a.status, serviceName: a.serviceName, date: a.date, time: a.time, name: a.name });
});

// ---------- painel do dono ----------
const sessions = new Set();
app.post('/api/owner/login', (req, res) => {
  if (String((req.body || {}).pin || '') !== OWNER_PIN)
    return res.status(401).json({ error: 'PIN incorreto' });
  const token = crypto.randomBytes(24).toString('hex');
  sessions.add(token);
  res.json({ token });
});
function requireOwner(req, res, next) {
  if (!sessions.has(req.headers['x-owner-token']))
    return res.status(401).json({ error: 'não autorizado' });
  next();
}
app.get('/api/owner/appointments', requireOwner, (req, res) => {
  expirePending();
  const list = [...db.appointments].sort((a, b) =>
    (a.date + a.time).localeCompare(b.date + b.time));
  res.json({ appointments: list, today: nowSP().date });
});
app.post('/api/owner/appointments/:id/decide', requireOwner, (req, res) => {
  const decision = (req.body || {}).decision;
  if (!['confirmed', 'rejected', 'cancelled'].includes(decision))
    return res.status(400).json({ error: 'decisão inválida' });
  expirePending();
  const a = db.appointments.find(x => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'pedido não encontrado' });
  if (decision === 'confirmed') {
    const clash = db.appointments.some(x => x.id !== a.id && x.date === a.date &&
      x.time === a.time && x.status === 'confirmed');
    if (clash) return res.status(409).json({ error: 'já existe horário confirmado nesse slot' });
  }
  a.status = decision; a.decidedAt = Date.now(); save();
  res.json({ ok: true, status: a.status });
});

app.get('/painel', (req, res) => res.sendFile(path.join(__dirname, 'public', 'painel.html')));

app.listen(PORT, () => console.log(`Freitas agendamento rodando na porta ${PORT}`));
