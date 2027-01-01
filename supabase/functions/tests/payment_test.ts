// Runs the real migrations in an in-memory Postgres and the real edge functions against a stand-in for Stripe and Resend.
// Nothing leaves the computer. Run from the root of the repository:
//   deno test --no-lock --node-modules-dir=none -A supabase/functions/tests/
import { PGlite } from 'npm:@electric-sql/pglite@0.6.4';
import { assert, assertEquals } from 'jsr:@std/assert@1';
import Stripe from 'npm:stripe@23.4.0';

Deno.env.set('SUPABASE_URL', 'http://db.test');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
Deno.env.set('STRIPE_SECRET_KEY', 'sk_test_x');
Deno.env.set('STRIPE_WEBHOOK_SECRET', 'whsec_test');
Deno.env.set('RESEND_API_KEY', 're_x');
Deno.env.set('SITE_URL', 'https://site.test');
const { handler: payment } = await import('../trip-payment/handler.ts');
const { handler: webhook } = await import('../stripe-webhook/handler.ts');

// ---- Database ----------------------------------------------------------------

const db = new PGlite();
// The parts of Supabase that the migrations lean on, with its habit of granting everything new in public to the API roles.
await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  create schema auth; grant usage on schema auth to public;
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt', true), ''), '{}')::jsonb $$;
  create schema cron;
  create function cron.schedule(text, text, text) returns bigint language sql as 'select 1::bigint';
`);
const readme = await Deno.readTextFile('README.md');
const order = [...readme.matchAll(/^\d+\. `(\w+\.sql)`/gm)].map((m) => m[1]);
assert(order.includes('add_online_payment.sql'), 'add_online_payment.sql is missing from the list in README.md');
for (const file of order) {
  const sql = await Deno.readTextFile(`supabase/migrations/${file}`);
  try {
    await db.exec(sql.replace(/^create extension.*$/gm, ''));
  } catch (e) {
    throw new Error(`${file}: ${(e as Error).message}`);
  }
}
await db.exec(`insert into public.admins values ('admin@site.test')`);

/** Runs a statement as one of the API roles, the way Supabase does. */
async function as(role: string, sql: string, params: unknown[] = [], email = '') {
  return await db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt', $1, true)`, [email ? JSON.stringify({ email }) : '']);
    await tx.exec(`set local role ${role}`);
    return await tx.query<Record<string, unknown>>(sql, params);
  });
}
const status = async (id: string) => (await db.query<{ payment_status: string }>('select payment_status from bookings where id = $1', [id])).rows[0]?.payment_status;
const taken = async (trip: string) => (await as('anon', 'select taken from trip_spots() where trip_id = $1', [trip])).rows[0]?.taken;

// ---- Stripe and Resend ---------------------------------------------------------

type Session = { id: string; status: string; url: string; metadata: Record<string, string>; payment_status: string; payment_intent: string | null; form: URLSearchParams };
const sessions = new Map<string, Session>();
const refunds: { key: string; intent: string }[] = [];
const mails: { to: string[]; subject: string; text: string; key: string }[] = [];
let refundAnswer: 'succeeded' | 'pending' | 'refuse' | 'offline' = 'succeeded';
let stripeDown = false;
let emailRefused = false;
let mailStatus = 200;
const answer = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (url.host === 'db.test') {
    const fn = url.pathname.split('/').pop()!;
    const args = await req.json().catch(() => ({})) as Record<string, unknown>;
    const names = Object.keys(args);
    const auth = req.headers.get('Authorization') ?? '';
    const role = auth === 'Bearer service' ? 'service_role' : auth === 'Bearer admin' ? 'authenticated' : 'anon';
    try {
      const params = names.map((n) => (args[n] && typeof args[n] === 'object' ? JSON.stringify(args[n]) : args[n] ?? null));
      const res = await as(role, `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`, params, role === 'authenticated' ? 'admin@site.test' : '');
      return answer(res.rows[0].r);
    } catch (e) {
      return answer({ message: (e as Error).message, code: 'P0001' }, 400);
    }
  }
  if (url.host === 'api.resend.com') {
    if (mailStatus === 200) mails.push({ ...(await req.json()), key: req.headers.get('Idempotency-Key') });
    return answer({}, mailStatus);
  }
  if (url.host !== 'api.stripe.com') throw new Error(`unexpected request to ${url}`);
  if (stripeDown) return answer({ error: { type: 'invalid_request_error', message: 'no' } }, 400);
  if (emailRefused) return answer({ error: { type: 'invalid_request_error', code: 'email_invalid', param: 'customer_email', message: 'Invalid email address' } }, 400);
  const [, , ...path] = url.pathname.split('/');
  if (path[0] === 'refunds') {
    if (refundAnswer === 'offline') throw new TypeError('network');
    if (refundAnswer === 'refuse') return answer({ error: { type: 'invalid_request_error', code: 'balance_insufficient', message: 'no money' } }, 400);
    const form = new URLSearchParams(await req.text());
    refunds.push({ key: req.headers.get('Idempotency-Key')!, intent: form.get('payment_intent')! });
    return answer({ id: 're_1', object: 'refund', status: refundAnswer });
  }
  if (path.length === 2) {
    const form = new URLSearchParams(await req.text());
    const id = `cs_${sessions.size + 1}`;
    const s = { id, object: 'checkout.session', status: 'open', url: `https://pay.test/${id}`, payment_status: 'unpaid', payment_intent: null, metadata: { kind: form.get('metadata[kind]')!, booking_id: form.get('metadata[booking_id]')! }, form };
    sessions.set(id, s);
    return answer({ ...s, form: undefined });
  }
  const s = sessions.get(path[2])!;
  if (path[3] === 'expire') {
    if (s.status !== 'open') return answer({ error: { type: 'invalid_request_error', message: 'not open' } }, 400);
    s.status = 'expired';
  }
  return answer({ ...s, form: undefined });
};

const signer = new Stripe('sk_test_x');
async function send(type: string, object: unknown, secret = 'whsec_test') {
  const payload = JSON.stringify({ id: 'evt_1', object: 'event', type, data: { object } });
  const header = await signer.webhooks.generateTestHeaderStringAsync({ payload, secret });
  return (await webhook(new Request('http://fn.test', { method: 'POST', body: payload, headers: { 'Stripe-Signature': header } }))).status;
}
async function call(body: unknown, auth = '') {
  const res = await payment(new Request('http://fn.test', { method: 'POST', body: JSON.stringify(body), headers: auth ? { Authorization: `Bearer ${auth}` } : {} }));
  return { code: res.status, ...(await res.json()) } as { code: number; error?: string; url?: string; token?: string; status?: string; sent?: number; left?: number };
}

// ---- Steps used by several tests ------------------------------------------------

async function newTrip(over: Record<string, unknown> = {}) {
  const t = { title: 'Mora IK – Almtuna IS', days: 30, departure_time: '12:00', price_member: 250, price_other: 300, capacity: 4, online_payment: true, cancel_hours: 36, ...over };
  const { rows } = await db.query<{ id: string }>(
    `insert into trips (title, trip_date, departure_time, price_member, price_other, capacity, online_payment, cancel_hours, published)
     values ($1, current_date + $2::int, $3, $4, $5, $6, $7, $8, true) returning id`,
    [t.title, t.days, t.departure_time, t.price_member, t.price_other, t.capacity, t.online_payment, t.cancel_hours]);
  return rows[0].id;
}
const people = (n: number, members = 0) => Array.from({ length: n }, (_, i) => ({ first_name: `Test${i}`, last_name: 'Person', is_member: i < members }));
const start = (trip: string, n = 1, members = 0) =>
  call({ action: 'start', trip_id: trip, email: 'Kund@Test.se', phone: '0701234567', passengers: people(n, members), privacy_accepted: true });

/** Books and returns the newest session with its booking. */
async function book(trip: string, n = 1, members = 0) {
  const r = await start(trip, n, members);
  assertEquals(r.code, 200, r.error);
  const s = [...sessions.values()].at(-1)!;
  assertEquals(r.url, s.url);
  const id = s.metadata.booking_id;
  const token = (await db.query<{ manage_token: string }>('select manage_token from bookings where id = $1', [id])).rows[0].manage_token;
  assertEquals(r.token, token);
  return { s, id, token };
}
async function pay(s: Session) {
  Object.assign(s, { status: 'complete', payment_status: 'paid', payment_intent: `pi_${s.id}` });
  return await send('checkout.session.completed', { ...s, form: undefined });
}
function reset() {
  mails.length = refunds.length = 0;
  refundAnswer = 'succeeded';
  stripeDown = false;
  emailRefused = false;
  mailStatus = 200;
}
const test = (name: string, fn: () => Promise<void>) => Deno.test({ name, sanitizeOps: false, sanitizeResources: false, fn: async () => { reset(); await fn(); } });

// ---- Tests ---------------------------------------------------------------------

test('booking, payment and confirmation', async () => {
  const trip = await newTrip();
  const { s, id, token } = await book(trip, 3, 1);
  assertEquals(await status(id), 'pending');
  assertEquals(await taken(trip), 3);
  // Prices come from the trip, in öre.
  assertEquals([s.form.get('line_items[0][price_data][unit_amount]'), s.form.get('line_items[0][quantity]')], ['25000', '1']);
  assertEquals([s.form.get('line_items[1][price_data][unit_amount]'), s.form.get('line_items[1][quantity]')], ['30000', '2']);
  assertEquals(s.form.get('success_url'), `https://site.test/bortaresor/bokning/?kod=${token}&betald=1`);
  const life = Number(s.form.get('expires_at')) - Date.now() / 1000;
  assert(life > 1800 && life < 45 * 60, `session life ${life}`);

  assertEquals(await pay(s), 200);
  assertEquals(await status(id), 'paid');
  assertEquals(mails.length, 1);
  assertEquals(mails[0].to, ['kund@test.se']);
  assert(mails[0].text.includes('850 kr') && mails[0].text.includes(token) && mails[0].text.includes('36 timmar'));
  // The same message again changes nothing.
  assertEquals(await pay(s), 200);
  assertEquals(mails.length, 1);
});

test('a forged message is refused', async () => {
  const { s, id } = await book(await newTrip());
  assertEquals(await send('checkout.session.completed', { ...s, form: undefined, payment_status: 'paid', payment_intent: 'pi_fake' }, 'whsec_wrong'), 400);
  assertEquals(await status(id), 'pending');
});

test('an unfinished or unrelated payment is ignored', async () => {
  const { s, id } = await book(await newTrip());
  assertEquals(await send('checkout.session.completed', { ...s, form: undefined, payment_status: 'unpaid' }), 200);
  assertEquals(await send('checkout.session.completed', { id: 'cs_shop', payment_status: 'paid', payment_intent: 'pi_shop', metadata: {} }), 200);
  assertEquals(await status(id), 'pending');
  assertEquals(refunds.length, 0);
});

test('the last seats cannot be sold twice, and come back when the payment page expires', async () => {
  const trip = await newTrip({ capacity: 2 });
  const { s, id } = await book(trip, 2);
  assertEquals((await start(trip)).error, 'trip_full');
  assertEquals(await send('checkout.session.expired', { ...s, form: undefined }), 200);
  assertEquals(await status(id), undefined);
  assertEquals(await taken(trip), 0);
  await book(trip, 2);
});

test('a hold that runs out frees the seats, but a late payment is still honoured', async () => {
  const trip = await newTrip({ capacity: 1 });
  const { s, id } = await book(trip);
  await db.query(`update bookings set hold_expires_at = now() - interval '1 minute' where id = $1`, [id]);
  assertEquals(await taken(trip), 0);
  assertEquals(await pay(s), 200);
  assertEquals(await status(id), 'paid');
});

test('a payment without a booking is refunded', async () => {
  const { s, id } = await book(await newTrip());
  await db.query('delete from bookings where id = $1', [id]);
  assertEquals(await pay(s), 200);
  assertEquals(refunds.map((r) => r.intent), [`pi_${s.id}`]);
  assertEquals(mails.length, 0);
});

test('seats are given back when Stripe cannot be reached', async () => {
  const trip = await newTrip();
  stripeDown = true;
  assertEquals((await start(trip)).error, 'payment_unavailable');
  assertEquals(await taken(trip), 0);
});

test('an address that only Stripe refuses is reported as such, and the seats are given back', async () => {
  const trip = await newTrip();
  emailRefused = true;
  assertEquals((await start(trip)).error, 'invalid_email');
  assertEquals(await taken(trip), 0);
});

test('a lost confirmation is sent when Stripe tries again', async () => {
  const { s, id } = await book(await newTrip());
  mailStatus = 500;
  assertEquals(await pay(s), 500);
  assertEquals(await status(id), 'paid');
  mailStatus = 200;
  assertEquals(await pay(s), 200);
  assertEquals(mails.length, 1);
});

test('resume and release before payment', async () => {
  const trip = await newTrip();
  const { s, id, token } = await book(trip);
  assertEquals((await call({ action: 'resume', token })).url, s.url);
  assertEquals((await call({ action: 'release', token })).status, 'released');
  assertEquals(s.status, 'expired');
  assertEquals(await status(id), undefined);
  // Paid at Stripe, but the message has not arrived yet: the booking must stay.
  const b = await book(trip);
  b.s.status = 'complete';
  assertEquals((await call({ action: 'release', token: b.token })).error, 'payment_in_progress');
  assertEquals(await status(b.id), 'pending');
});

test('cancelling in time repays once and frees the seat', async () => {
  const trip = await newTrip();
  const { s, id, token } = await book(trip);
  await pay(s);
  assertEquals((await call({ action: 'cancel', token })).status, 'refunded');
  assertEquals((await call({ action: 'cancel', token })).error, 'not_refundable');
  assertEquals(refunds.length, 1);
  assertEquals(await status(id), 'refunded');
  assertEquals(await taken(trip), 0);
  const ref = id.slice(0, 8).toUpperCase();
  assertEquals(mails.map((m) => m.subject), [`Bokningsbekräftelse: Mora IK – Almtuna IS [Ref ${ref}]`, `Avbokad: Mora IK – Almtuna IS [Ref ${ref}]`]);
  // A late copy of the payment message must not bring the booking back.
  assertEquals(await pay(s), 200);
  assertEquals(await status(id), 'refunded');
});

test('too late to cancel, except for an administrator', async () => {
  for (const over of [{ days: 1, departure_time: '00:00' }, { cancel_hours: null }]) {
    const { s, id, token } = await book(await newTrip(over));
    await pay(s);
    assertEquals((await call({ action: 'cancel', token })).error, 'cancel_too_late');
    assertEquals((await call({ action: 'refund', booking_id: id })).error, 'forbidden');
    assertEquals((await call({ action: 'refund', booking_id: id }, 'admin')).status, 'refunded');
  }
});

test('a refused refund can be tried again with a new key, an unanswered one with the same', async () => {
  const { s, id } = await book(await newTrip());
  await pay(s);
  refundAnswer = 'refuse';
  assertEquals((await call({ action: 'refund', booking_id: id }, 'admin')).status, 'refund_failed');
  assertEquals(mails.length, 1); // only the confirmation
  refundAnswer = 'offline';
  assertEquals((await call({ action: 'refund', booking_id: id }, 'admin')).status, 'refunding');
  refundAnswer = 'pending';
  assertEquals((await call({ action: 'refund', booking_id: id }, 'admin')).status, 'refunding');
  assertEquals(refunds.map((r) => r.key), [`trip-refund-${id}-2`]);
  assertEquals(await send('refund.updated', { status: 'succeeded', payment_intent: `pi_${s.id}`, metadata: { kind: 'trip' } }), 200);
  assertEquals(await status(id), 'refunded');
  assertEquals(await send('refund.failed', { status: 'failed', payment_intent: `pi_${s.id}` }), 200);
  assertEquals(await status(id), 'refund_failed');
  // Out of order: must not hide the failure.
  assertEquals(await send('charge.refunded', { refunded: true, payment_intent: `pi_${s.id}` }), 200);
  assertEquals(await status(id), 'refund_failed');
});

test('refunds made in the Stripe dashboard', async () => {
  const { s, id } = await book(await newTrip());
  await pay(s);
  await send('charge.refunded', { refunded: false, payment_intent: `pi_${s.id}` });
  await send('refund.updated', { status: 'succeeded', payment_intent: `pi_${s.id}`, metadata: {} });
  assertEquals(await status(id), 'paid'); // a part of the amount
  await send('charge.refunded', { refunded: true, payment_intent: `pi_${s.id}` });
  assertEquals(await status(id), 'refunded');
});

test('the two ways to book do not mix, and booking without payment works as before', async () => {
  const sql = `select book_trip($1, 'a@b.se', '0701234567', $2, true) as r`;
  const online = await newTrip();
  let message = '';
  await as('anon', sql, [online, JSON.stringify(people(1))]).catch((e) => (message = e.message));
  assertEquals(message, 'wrong_payment_method');
  const plain = await newTrip({ online_payment: false });
  assertEquals((await start(plain)).error, 'wrong_payment_method');
  const r = (await as('anon', sql, [plain, JSON.stringify(people(2, 1))])).rows[0].r as { total_price: number; booking_id: string };
  assertEquals(r.total_price, 550);
  assertEquals(await taken(plain), 2);
  assertEquals((await as('authenticated', 'update bookings set paid = true where id = $1 returning id', [r.booking_id], 'admin@site.test')).rows.length, 1);
  assertEquals((await as('authenticated', 'delete from trips where id = $1 returning id', [plain], 'admin@site.test')).rows.length, 1);
});

test('administrators cannot delete or tick off money in Stripe', async () => {
  const trip = await newTrip();
  const { s, id } = await book(trip);
  await pay(s);
  const admin = (sql: string, p: unknown[]) => as('authenticated', sql, p, 'admin@site.test').then((r) => r.rows.length);
  assertEquals(await admin('delete from bookings where id = $1 returning id', [id]), 0);
  assertEquals(await admin('delete from passengers where booking_id = $1 returning id', [id]), 0);
  assertEquals(await admin('delete from trips where id = $1 returning id', [trip]), 0);
  assertEquals(await admin('update bookings set paid = false where id = $1 returning id', [id]), 0);
  await call({ action: 'refund', booking_id: id }, 'admin');
  assertEquals(await admin('delete from trips where id = $1 returning id', [trip]), 1);
});

test('visitors cannot reach the payment functions or the bookings', async () => {
  const { id, token } = await book(await newTrip());
  for (const role of ['anon', 'authenticated']) {
    for (const sql of [
      `select confirm_trip_payment('${id}', 'pi_x')`, `select begin_trip_refund('${id}', true)`, `select release_trip_booking('${id}')`,
      `select get_trip_payment('${id}')`, `select finish_trip_refund('pi_x', true)`, `select set_trip_payment_session('${id}', 'x')`,
      `select set_trip_confirmation_sent('${id}')`, `select start_trip_payment('${id}', 'a', 'b', '[]', true)`, `select trip_letters_due('${id}', 'reminder')`, `select set_trip_letter_sent('${id}', 'reminder')`,
    ]) {
      let message = 'allowed';
      await as(role, sql).catch((e) => (message = e.message));
      assert(message.includes('permission denied'), `${role}: ${sql}: ${message}`);
    }
  }
  const mine = (await as('anon', 'select my_trip_booking($1) as r', [token])).rows[0].r as Record<string, unknown>;
  assertEquals([mine.status, mine.total_price, 'email' in mine], ['pending', 300, false]);
  assertEquals((await as('anon', 'select my_trip_booking($1) as r', [id])).rows[0].r, null);
});

test('letters go once to each paid booking, and only from an administrator', async () => {
  const trip = await newTrip({ capacity: 10 });
  const a = await book(trip, 2);
  const cancelled = await book(trip);
  await pay(a.s);
  await pay(cancelled.s);
  await call({ action: 'cancel', token: cancelled.token });
  await book(trip); // never paid
  mails.length = 0;
  const letter = (kind: string, auth = 'admin', trip_id = trip) => call({ action: 'letter', trip_id, kind }, auth);
  assertEquals((await letter('going_ahead', '')).error, 'forbidden');
  assertEquals((await letter('other')).error, 'bad_request');
  let r = await letter('going_ahead');
  assertEquals([r.sent, r.left], [1, 0]);
  assertEquals(mails[0].subject, `Resan blir av: Mora IK – Almtuna IS [Ref ${a.id.slice(0, 8).toUpperCase()}]`);
  for (const part of ['Antal resenärer: 2', 'fortfarande avboka', '36 timmar', a.token]) assert(mails[0].text.includes(part), part);
  // Again: only the one who has paid since then.
  const late = await book(trip);
  await pay(late.s);
  mails.length = 0;
  r = await letter('going_ahead');
  assertEquals([r.sent, r.left, mails.length], [1, 0, 1]);
  assert(mails[0].text.includes(late.token));
  // The reminder is counted on its own. A letter that could not be sent is still due.
  mails.length = 0;
  mailStatus = 500;
  r = await letter('reminder');
  assertEquals([r.sent, r.left], [0, 2]);
  mailStatus = 200;
  await db.query('update trips set cancel_hours = null where id = $1', [trip]);
  r = await letter('reminder');
  assertEquals([r.sent, r.left], [2, 0]);
  assert(mails[0].subject.startsWith('Påminnelse: ') && !mails[0].text.includes('avboka'));
  assertEquals((await letter('reminder')).sent, 0);
  assertEquals((await letter('reminder', 'admin', await newTrip({ days: -2 }))).error, 'trip_over');
});

test('forgotten unpaid bookings are cleaned up', async () => {
  const { id } = await book(await newTrip());
  await db.query(`select private.delete_unpaid_bookings()`);
  assertEquals(await status(id), 'pending');
  await db.query(`update bookings set created_at = now() - interval '5 days' where id = $1`, [id]);
  await db.query(`select private.delete_unpaid_bookings()`);
  assertEquals(await status(id), undefined);
});

// ---- The log of what the administrators do ---------------------------------------

const ADMIN = 'admin@site.test';
type Row = { admin_email: string; action: string; subject: string | null; details: Record<string, unknown> };
const log = async () => (await db.query<Row>('select admin_email, action, subject, details from admin_log order by id')).rows;
const asAdmin = (sql: string, params: unknown[] = []) => as('authenticated', sql, params, ADMIN);

test('changes by an administrator are logged, with who and what', async () => {
  await db.query('delete from admin_log');
  const trip = (await asAdmin(`insert into trips (title, trip_date, price_member, price_other, capacity) values ('Loggresa', current_date + 9, 1, 2, 3) returning id`)).rows[0].id as string;
  await asAdmin('update trips set price_other = 5 where id = $1', [trip]);
  await asAdmin('update trips set price_other = 5 where id = $1', [trip]); // nothing new
  const member = (await asAdmin(`insert into members (first_name, last_name, email) values ('Hemlig', 'Person', 'hemlig@test.se') returning id`)).rows[0].id as string;
  await asAdmin(`update members set last_name = 'Hemligare', paid_season = 2026 where id = $1`, [member]);
  await asAdmin('update members set confirmation_sent_at = now() where id = $1', [member]); // the system's own field
  await asAdmin('delete from members where id = $1', [member]);
  const rows = await log();
  assertEquals(rows.map((r) => r.action), ['trips.insert', 'trips.update', 'members.insert', 'members.update', 'members.delete']);
  assert(rows.every((r) => r.admin_email === ADMIN));
  assertEquals([rows[1].subject, rows[1].details.changed], ['Loggresa', { price_other: [2, 5] }]);
  assertEquals([rows[3].details.fields, rows[3].details.changed], [['last_name', 'paid_season'], { paid_season: [null, 2026] }]);
  // Nobody is named, so that a deleted member does not live on in the log.
  assert(!/hemlig/i.test(JSON.stringify(rows)), JSON.stringify(rows));
});

test('bookings are logged, but not a second time when the trip goes', async () => {
  const trip = await newTrip({ online_payment: false, cancel_hours: null });
  const add = async () => (await db.query<{ id: string }>(`insert into bookings (trip_id, email, phone, total_price) values ($1, 'kund@test.se', '0701234567', 1) returning id`, [trip])).rows[0].id;
  const [one] = [await add(), await add()];
  await db.query('delete from admin_log');
  await asAdmin('update bookings set paid = true where id = $1', [one]);
  await asAdmin('delete from bookings where id = $1', [one]);
  await asAdmin('delete from trips where id = $1', [trip]);
  const rows = await log();
  assertEquals(rows.map((r) => r.action), ['bookings.update', 'bookings.delete', 'trips.delete']);
  assertEquals(rows[0].details.changed, { paid: [false, true] });
  assert(!JSON.stringify(rows).includes('kund@test.se'));
});

test('visitors and the system leave nothing in the log', async () => {
  await db.query('delete from admin_log');
  const { s } = await book(await newTrip());
  await pay(s);
  await db.query(`update trips set capacity = capacity + 1`);
  assertEquals(await log(), []);
});

test('only administrators read the log, and nobody rewrites it', async () => {
  await db.query('delete from admin_log');
  await asAdmin(`select log_admin_action('export', 'medlemslistan')`);
  assertEquals((await asAdmin('select * from admin_log')).rows.length, 1);
  assertEquals((await as('authenticated', 'select * from admin_log', [], 'other@site.test')).rows.length, 0);
  const refused = async (run: () => Promise<unknown>, what: string) => {
    let ok = false;
    try { await run(); ok = true; } catch { /* as it should be */ }
    assert(!ok, what);
  };
  await refused(() => as('anon', 'select * from admin_log'), 'anon reads');
  await refused(() => asAdmin('delete from admin_log'), 'admin deletes');
  await refused(() => asAdmin(`update admin_log set admin_email = 'x'`), 'admin updates');
  await refused(() => asAdmin(`insert into admin_log (admin_email, action) values ('other@site.test', 'x')`), 'admin inserts');
  await refused(() => as('service_role', 'delete from admin_log'), 'service role deletes');
  await refused(() => as('authenticated', `select log_admin_action('export', 'x')`, [], 'other@site.test'), 'another user logs');
  await refused(() => as('anon', `select log_admin_action('export', 'x')`), 'anon logs');
  await refused(() => asAdmin(`select log_admin_action('trips.delete', 'x')`), 'an action only the database may log');
});

test('refunds and letters about a trip are logged when an administrator sends them', async () => {
  const trip = await newTrip();
  const { s, id } = await book(trip);
  await pay(s);
  const other = await book(trip);
  await pay(other.s);
  await db.query('delete from admin_log');
  await call({ action: 'letter', trip_id: trip, kind: 'reminder' }, 'admin');
  await call({ action: 'refund', booking_id: id }, 'admin');
  await call({ action: 'cancel', token: other.token }); // by the traveller
  assertEquals((await log()).map((r) => [r.action, r.subject, r.details.count ?? r.details.status]), [
    ['trip_letter', 'Mora IK – Almtuna IS', 2],
    ['refund', 'Mora IK – Almtuna IS', 'refunded'],
  ]);
});

test('the log is cleared after a year', async () => {
  await db.query('delete from admin_log');
  await db.query(`insert into admin_log (at, admin_email, action) values (now() - interval '366 days', 'a', 'x'), (now() - interval '364 days', 'b', 'x')`);
  await db.query('select private.delete_old_admin_log(365)');
  assertEquals((await log()).map((r) => r.admin_email), ['b']);
});
