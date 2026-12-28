// Local only: create "Your Salon" (nail bar) with a busy Saturday line, for the demo video.
const { chromium } = require('playwright');
const fs = require('fs');
const { execFileSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787';
const OUT = __dirname + '/state.json';
const sql = (q) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'chairline-db', '--local', '--json', '--command', q], { cwd: '/home/user/SHADOWHQ', encoding: 'utf8' });
(async () => {
  sql("DELETE FROM rate_limits");
  const browser = await chromium.launch();
  const page = await (await browser.newContext()).newPage();
  const j = (path, body) => page.evaluate(async ([p, b]) => {
    const r = await fetch(p, { method: b === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) });
    return { status: r.status, json: await r.json().catch(() => null) };
  }, [path, body]);
  const must = (r, what) => { if (r.status !== 200) throw new Error(what + ' ' + r.status + ' ' + JSON.stringify(r.json)); return r.json; };
  await page.goto(BASE + '/tcf');
  must(await j('/api/tcf/login', { email: 'tcf@local.test', password: 'tcf-local-password' }), 'tcf login');
  const list = must(await j('/api/tcf/shops'), 'list');
  const old = list.shops.find((s) => s.slug === 'yoursalon');
  if (old) must(await j(`/api/tcf/shops/${old.id}/delete`, { confirm: 'yoursalon' }), 'delete');
  const cr = must(await j('/api/tcf/shops', { kind: 'nails', name: 'Your Salon', slug: 'yoursalon', ownerEmail: 'owner@yoursalon.test', plan: 'starter', concept: false }), 'create');
  const { pin, password } = cr.created;

  await page.goto(BASE + '/admin');
  must(await j('/api/owner/login', { email: 'owner@yoursalon.test', password }), 'owner login');
  let v = must(await j('/api/owner/settings'), 'settings');
  const names = ['Mia', 'Leah', 'Jade'];
  for (let i = v.barbers.length; i < 3; i++) must(await j('/api/owner/barbers', { name: names[i] }), 'add tech');
  v = must(await j('/api/owner/settings'), 'settings');
  const body = {
    name: 'Your Salon', short: 'Your Salon', colour: '#D9A3A0', reviewUrl: '', staff: v.shop.staff, seat: v.shop.seat,
    hours: v.hours.map((h) => ({ weekday: h.weekday, opens: '00:00', closes: '23:45' })), closures: [], bookingsOn: true, firstFreeOn: true,
    bookDaysAhead: 14, bookNoticeMinutes: 0, lastBooking: null, holdMinutes: 10,
    barbers: v.barbers.slice(0, 3).map((b, i) => ({ id: b.id, name: names[i], chair: i + 1, workingDays: '1111111', active: true, takesBookings: true, services: null })),
    services: v.services.map((s) => ({ id: s.id, name: s.name, minutes: s.minutes, active: true }))
  };
  must(await j('/api/owner/settings', body), 'save settings');
  v = must(await j('/api/owner/settings'), 'settings');
  const svc = Object.fromEntries(v.services.map((s) => [s.name, s.id]));
  const techs = v.barbers.slice(0, 3);
  fs.writeFileSync(OUT, JSON.stringify({ pin, password, tvUrl: v.shop.backupTvUrl, svc, techs: techs.map((t) => ({ id: t.id, name: t.name })) }, null, 2));

  // Board: three in the desks, five waiting
  await page.goto(BASE + '/s/yoursalon/board');
  must(await j('/api/s/yoursalon/board/login', { pin }), 'board login');
  const walk = async (name, service, pref = null) => must(await j('/api/s/yoursalon/board/walkins', { name, serviceId: svc[service], barberPref: pref }), 'walkin ' + name);
  await walk('Sofia', 'Gel manicure', techs[0].id);
  await walk('Amy', 'BIAB infill', techs[1].id);
  await walk('Grace', 'Acrylic full set', techs[2].id);
  let b = must(await j('/api/s/yoursalon/board'), 'board');
  for (const [i, t] of b.line.slice(0, 3).entries()) {
    must(await j(`/api/s/yoursalon/board/tickets/${t.id}/call`, { barberId: techs[i].id }), 'call');
    must(await j(`/api/s/yoursalon/board/tickets/${t.id}/seat`, {}), 'seat');
  }
  await walk('Hannah', 'Gel manicure');
  must(await j('/api/s/yoursalon/tickets', { name: 'Ama', phone: '07700900461', serviceId: svc['Gel pedicure'], barberPref: null }), 'join Ama');
  fs.writeFileSync(__dirname + '/board0.json', JSON.stringify(must(await j('/api/s/yoursalon/board'), 'board'), null, 2));
  await browser.close();
  // Desk clients have been in for a while
  sql("UPDATE tickets SET seated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-38 minutes'), called_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-39 minutes'), joined_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-55 minutes') WHERE name='Sofia' AND shop_id=(SELECT id FROM shops WHERE slug='yoursalon')");
  sql("UPDATE tickets SET seated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-47 minutes'), called_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-48 minutes'), joined_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-60 minutes') WHERE name='Amy' AND shop_id=(SELECT id FROM shops WHERE slug='yoursalon')");
  sql("UPDATE tickets SET seated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-52 minutes'), called_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-53 minutes'), joined_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-70 minutes') WHERE name='Grace' AND shop_id=(SELECT id FROM shops WHERE slug='yoursalon')");
  sql("UPDATE tickets SET joined_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-24 minutes') WHERE name='Hannah' AND shop_id=(SELECT id FROM shops WHERE slug='yoursalon')");
  sql("UPDATE tickets SET joined_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-15 minutes') WHERE name='Ama' AND shop_id=(SELECT id FROM shops WHERE slug='yoursalon')");
  console.log(sql("SELECT name, status, joined_at, seated_at FROM tickets WHERE shop_id=(SELECT id FROM shops WHERE slug='yoursalon')").slice(0, 1500));
})().catch((e) => { console.error(e); process.exit(1); });
