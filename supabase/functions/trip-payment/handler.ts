// Online payment of away trips. Called from the site with { action, ... }:
//   start    book and get the address of Stripe's payment page          (anyone)
//   resume   the payment page again, for a booking not yet paid           (token from the booker's link)
//   release  give up a booking that has not been paid                      (token)
//   cancel   cancel a paid booking and get the money back, in time         (token)
//   refund   cancel any booking, at any time                               (administrator, booking_id)
//   letter   mail those who have paid: 'going_ahead' or 'reminder'         (administrator, trip_id, kind)
// Prices, seats and deadlines are decided in the database, never by the caller. A booking becomes paid only through stripe-webhook.
import { createClient } from 'npm:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@23.4.0';
import { type BookingDetails, bookingUrl, db, type LetterBooking, letterSubject, letterText, mailSubject, reference, refund, refundText, sendMail, SITE_URL, stripeClient, tripWhen } from '../_shared/trip-payment.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The shortest life Stripe allows is 30 minutes. One extra covers clocks that differ. The database holds the seats for 45.
const SESSION_MINUTES = 31;
// Letters per call, so that a call never comes near the time limit. The admin page calls again while there are some left.
const LETTERS_PER_CALL = 20;

// Codes from the database that the site has a text for. Anything else is logged and reported as 'failed'.
const KNOWN = ['privacy_not_accepted', 'invalid_email', 'invalid_phone', 'invalid_passengers', 'invalid_passenger', 'trip_not_found', 'trip_over', 'trip_closed', 'trip_full', 'wrong_payment_method', 'booking_not_found', 'cancel_too_late', 'not_refundable'];

export async function handler(req: Request): Promise<Response> {
  // DEV_ORIGIN (for example http://localhost:4321) is only set while the payment is being tested from a local copy of the site.
  const dev = Deno.env.get('DEV_ORIGIN');
  const site = dev && req.headers.get('Origin') === dev ? dev : SITE_URL;
  const cors = {
    'Access-Control-Allow-Origin': site,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  const dbError = (error: { message: string }) => {
    const code = KNOWN.find((c) => error.message === c);
    if (!code) console.error('database', error.message);
    return code ? json({ error: code }, 400) : json({ error: 'failed' }, 500);
  };

  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const stripe = stripeClient();
  if (!stripe) return json({ error: 'not_configured' }, 503);

  let input: Record<string, unknown>;
  try {
    input = await req.json();
    if (!input || typeof input !== 'object') throw new Error();
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  const admin = db();

  if (input.action === 'start') {
    if (typeof input.trip_id !== 'string' || !UUID.test(input.trip_id)) return json({ error: 'trip_not_found' }, 400);
    const { data, error } = await admin.rpc('start_trip_payment', {
      p_trip_id: input.trip_id,
      p_email: input.email,
      p_phone: input.phone,
      p_passengers: input.passengers,
      p_privacy_accepted: input.privacy_accepted === true,
    });
    if (error) return dbError(error);
    const booking = data as BookingDetails;
    let session: Stripe.Checkout.Session | null = null;
    try {
      session = await createSession(stripe, booking, site);
      const { data: saved, error: saveError } = await admin.rpc('set_trip_payment_session', { p_booking_id: booking.booking_id, p_session_id: session.id });
      if (saveError || saved !== true || !session.url) throw new Error(saveError?.message ?? 'session not saved');
      // The token lets the visitor's browser find the unpaid booking again.
      return json({ url: session.url, token: booking.manage_token });
    } catch (e) {
      console.error('start', booking.booking_id, e instanceof Error ? e.message : e);
      // Nobody has seen the payment page, so give the seats back at once.
      if (session) await stripe.checkout.sessions.expire(session.id).catch(() => {});
      await admin.rpc('release_trip_booking', { p_booking_id: booking.booking_id });
      // Stripe is stricter than the database about what an e-mail address may look like. The visitor can correct that.
      if (e instanceof Stripe.errors.StripeError && (e.code === 'email_invalid' || e.param === 'customer_email')) return json({ error: 'invalid_email' }, 400);
      return json({ error: 'payment_unavailable' }, 502);
    }
  }

  if (input.action === 'letter') {
    if (!(await callerIsAdmin(req))) return json({ error: 'forbidden' }, 403);
    const { trip_id, kind } = input;
    if (typeof trip_id !== 'string' || !UUID.test(trip_id)) return json({ error: 'trip_not_found' }, 400);
    if (kind !== 'going_ahead' && kind !== 'reminder') return json({ error: 'bad_request' }, 400);
    const { data, error } = await admin.rpc('trip_letters_due', { p_trip_id: trip_id, p_kind: kind });
    if (error) return dbError(error);
    const due = data as LetterBooking[];
    if (due.length) await logAction(req, 'trip_letter', due[0].title, { kind, count: Math.min(due.length, LETTERS_PER_CALL) });
    let sent = 0;
    for (const [i, b] of due.slice(0, LETTERS_PER_CALL).entries()) {
      if (i > 0) await new Promise((r) => setTimeout(r, 600)); // stay under Resend's request rate limit
      if ((await sendMail(b.email, letterSubject(kind, b), letterText(kind, b), `trip-${kind}-${b.booking_id}`)) !== 'sent') continue;
      sent++;
      const { error: markError } = await admin.rpc('set_trip_letter_sent', { p_booking_id: b.booking_id, p_kind: kind });
      if (markError) console.error('set_trip_letter_sent', b.booking_id, markError.message);
    }
    return json({ sent, left: due.length - sent });
  }

  // Everything below is about one existing booking.
  const asAdmin = input.action === 'refund';
  if (asAdmin && !(await callerIsAdmin(req))) return json({ error: 'forbidden' }, 403);
  const key = asAdmin ? input.booking_id : input.token;
  if (typeof key !== 'string' || !UUID.test(key)) return json({ error: 'booking_not_found' }, 404);
  const { data, error } = await admin.rpc('get_trip_payment', asAdmin ? { p_booking_id: key } : { p_token: key });
  if (error) return dbError(error);
  if (!data) return json({ error: 'booking_not_found' }, 404);
  const booking = data as BookingDetails;

  if (input.action === 'resume') {
    if (booking.status !== 'pending' || !booking.session_id) return json({ error: 'not_pending' }, 409);
    try {
      const session = await stripe.checkout.sessions.retrieve(booking.session_id);
      return session.status === 'open' && session.url ? json({ url: session.url }) : json({ error: 'not_pending' }, 409);
    } catch (e) {
      console.error('resume', booking.booking_id, e instanceof Error ? e.message : e);
      return json({ error: 'payment_unavailable' }, 502);
    }
  }

  if (input.action === 'release' || (asAdmin && booking.status === 'pending')) {
    if (booking.status !== 'pending') return json({ error: 'not_pending' }, 409);
    // Close the payment page first. Otherwise someone could pay for seats that have been given back.
    if (!(await closeSession(stripe, booking))) return json({ error: 'payment_in_progress' }, 409);
    const { error: releaseError } = await admin.rpc('release_trip_booking', { p_booking_id: booking.booking_id });
    if (releaseError) return dbError(releaseError);
    if (asAdmin) await logAction(req, 'refund', booking.title, { id: booking.booking_id, status: 'released' });
    return json({ status: 'released' });
  }

  if (input.action === 'cancel' || asAdmin) {
    const { data: begun, error: beginError } = await admin.rpc('begin_trip_refund', { p_booking_id: booking.booking_id, p_as_admin: asAdmin });
    if (beginError) return dbError(beginError);
    const cancelled = begun as BookingDetails;
    const result = await refund(stripe, admin, cancelled);
    if (asAdmin) await logAction(req, 'refund', cancelled.title, { id: cancelled.booking_id, status: result });
    // The letter says that the money is on its way, so it is only sent when Stripe has not refused. A lost letter does not undo the refund.
    if (result !== 'refund_failed') {
      await sendMail(cancelled.email, mailSubject('Avbokad', cancelled), refundText(cancelled, asAdmin), `trip-refund-mail-${cancelled.booking_id}`);
    }
    return json({ status: result });
  }

  return json({ error: 'bad_request' }, 400);
}

/** The database as the one who called, with that person's rights and name. */
const asCaller = (req: Request) =>
  createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  });

async function callerIsAdmin(req: Request) {
  const { data } = await asCaller(req).rpc('am_i_admin');
  return data === true;
}

/** Writes to the log of what the administrators do. The work itself is not undone if that fails. */
async function logAction(req: Request, action: string, subject: string, details: Record<string, unknown>) {
  const { error } = await asCaller(req).rpc('log_admin_action', { p_action: action, p_subject: subject, p_details: details });
  if (error) console.error('log', error.message);
}

function createSession(stripe: Stripe, b: BookingDetails, site: string) {
  const metadata = { kind: 'trip', booking_id: b.booking_id };
  return stripe.checkout.sessions.create(
    {
      mode: 'payment',
      locale: 'sv',
      client_reference_id: b.booking_id,
      customer_email: b.email,
      expires_at: Math.floor(Date.now() / 1000) + SESSION_MINUTES * 60,
      // Always charge in kronor, so the amount paid is the amount booked.
      adaptive_pricing: { enabled: false },
      line_items: b.lines.map((l) => ({
        quantity: l.quantity,
        price_data: {
          currency: 'sek',
          unit_amount: l.price * 100, // öre
          product_data: { name: `Bussresa ${b.title} (${l.is_member ? 'medlem' : 'övrig'})`, description: tripWhen(b) },
        },
      })),
      metadata,
      payment_intent_data: { description: `${b.title} ${b.trip_date}, referens ${reference(b)}`, metadata },
      success_url: `${bookingUrl(b, site)}&betald=1`,
      cancel_url: bookingUrl(b, site),
    },
    { idempotencyKey: `trip-session-${b.booking_id}` },
  );
}

/** True when the booking can no longer be paid. */
async function closeSession(stripe: Stripe, b: BookingDetails) {
  if (!b.session_id) return false; // the page is being created at this moment
  try {
    await stripe.checkout.sessions.expire(b.session_id);
    return true;
  } catch {
    // Not open any more: either it has run out, or it was just paid.
    try {
      return (await stripe.checkout.sessions.retrieve(b.session_id)).status === 'expired';
    } catch {
      return false;
    }
  }
}
