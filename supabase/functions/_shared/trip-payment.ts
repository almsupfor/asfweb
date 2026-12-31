// Shared by trip-payment and stripe-webhook: clients, formatting, letters and the refund itself.
import { createClient } from 'npm:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@23.4.0';

export const SITE_URL = Deno.env.get('SITE_URL') ?? 'https://almtunasupporter.se';
const MAIL_FROM = Deno.env.get('TRIP_MAIL_FROM') ?? 'Almtuna Supporterförening <bortaresor@almtunasupporter.se>';
const REPLY_TO = Deno.env.get('REPLY_TO') ?? 'almtunasupporter@gmail.com';

/** What private.booking_details() in the database returns. */
export interface BookingDetails {
  booking_id: string;
  manage_token: string;
  status: 'manual' | 'pending' | 'paid' | 'refunding' | 'refunded' | 'refund_failed';
  email: string;
  total_price: number;
  session_id: string | null;
  payment_intent: string | null;
  refund_attempts: number;
  confirmation_sent_at: string | null;
  title: string;
  trip_date: string;
  departure_time: string | null;
  departure_place: string | null;
  cancel_hours: number | null;
  lines: { is_member: boolean; price: number; quantity: number }[];
}

export const db = () =>
  createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

/** Null until the secret STRIPE_SECRET_KEY has been set. */
export const stripeClient = () => {
  const key = Deno.env.get('STRIPE_SECRET_KEY');
  return key ? new Stripe(key, { httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 1, timeout: 15_000 }) : null;
};

export const reference = (b: BookingDetails) => b.booking_id.slice(0, 8).toUpperCase();
/** The reference makes every subject unique. Otherwise mail programs put several bookings of one trip in the same conversation. */
export const mailSubject = (what: string, b: BookingDetails) => `${what}: ${b.title} [Ref ${reference(b)}]`;
export const bookingUrl = (b: BookingDetails, site = SITE_URL) => `${site}/bortaresor/bokning/?kod=${b.manage_token}`;

export const tripWhen = (b: BookingDetails) =>
  [
    new Date(`${b.trip_date}T12:00:00Z`).toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
    b.departure_time && `avgång ${b.departure_time.slice(0, 5)}`,
    b.departure_place,
  ].filter(Boolean).join(', ');

export const confirmationText = (b: BookingDetails) => `Hej!

Din bokning är betald. Det här mejlet är din bekräftelse.

${b.title}
${tripWhen(b)}

${b.lines.map((l) => `${l.quantity} × ${l.is_member ? 'medlem' : 'övrig'}, ${l.price} kr`).join('\n')}
Betalt: ${b.total_price} kr
Referens: ${reference(b)}

${b.cancel_hours === null
    ? 'Bokningen kan inte avbokas. Ställer föreningen in resan får du tillbaka pengarna.'
    : `Du kan avboka och få tillbaka pengarna fram till ${b.cancel_hours === 0 ? '' : `${b.cancel_hours} timmar före `}${b.departure_time ? 'avgång' : 'resans dag'}.`}

Se din bokning${b.cancel_hours === null ? '' : ' eller avboka'} här:
${bookingUrl(b)}

Skicka inte länken vidare. Den som har den kan se${b.cancel_hours === null ? '' : ' och avboka'} bokningen.

Frågor? Svara på det här mejlet eller skriv till ${REPLY_TO}.

Hälsningar
Almtuna Supporterförening
`;

export const refundText = (b: BookingDetails, byAssociation: boolean) => `Hej!

${byAssociation ? 'Föreningen har avbokat din bokning och betalar tillbaka pengarna.' : 'Din bokning är avbokad och vi betalar tillbaka pengarna.'}

${b.title}
${tripWhen(b)}

Belopp: ${b.total_price} kr
Referens: ${reference(b)}

Pengarna går tillbaka samma väg som du betalade. Det kan ta några bankdagar innan de syns på ditt konto.

Frågor? Svara på det här mejlet eller skriv till ${REPLY_TO}.

Hälsningar
Almtuna Supporterförening
`;

export type LetterKind = 'going_ahead' | 'reminder';
/** What trip_letters_due() in the database adds to the booking. */
export type LetterBooking = BookingDetails & { can_cancel: boolean };

export const letterSubject = (kind: LetterKind, b: BookingDetails) => mailSubject(kind === 'reminder' ? 'Påminnelse' : 'Resan blir av', b);

// The information about the trip is not repeated here: it is written for those who have not booked yet ("if enough people sign up").
export function letterText(kind: LetterKind, b: LetterBooking) {
  const travellers = b.lines.reduce((n, l) => n + l.quantity, 0);
  return `Hej!

${kind === 'reminder' ? 'Snart är det dags! Här är en påminnelse om resan du har bokat.' : 'Nu är det klart att resan blir av.'}

${b.title}
${tripWhen(b)}

Antal resenärer: ${travellers}
Referens: ${reference(b)}

Information om resan finns på din bokningssida:
${bookingUrl(b)}
${b.can_cancel ? `
Du kan fortfarande avboka och få tillbaka pengarna fram till ${b.cancel_hours ? `${b.cancel_hours} timmar före ` : ''}${b.departure_time ? 'avgång' : 'resans dag'}. Det gör du på samma sida.\n` : ''}
Har det hänt något, eller har du frågor? Svara på det här mejlet eller skriv till ${REPLY_TO}.

Hälsningar
Almtuna Supporterförening
`;
}

/** 'retry' means that a later attempt may work, 'rejected' that this letter will never be accepted (for example a bad address). */
export async function sendMail(to: string, subject: string, text: string, key: string): Promise<'sent' | 'retry' | 'rejected'> {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey) return 'retry';
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      // The key makes Resend send the letter once, also when Stripe delivers the same message twice.
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ from: MAIL_FROM, to: [to], reply_to: REPLY_TO, subject, text }),
      signal: AbortSignal.timeout(8000),
    });
    await res.body?.cancel();
    if (res.ok) return 'sent';
    return res.status === 400 || res.status === 422 ? 'rejected' : 'retry';
  } catch {
    return 'retry';
  }
}

/**
 * Asks Stripe to repay a booking that begin_trip_refund() has just marked as cancelled.
 * If Stripe cannot be reached the outcome is unknown: the booking stays 'refunding', and a new try from /admin reuses the same key.
 */
export async function refund(stripe: Stripe, admin: ReturnType<typeof db>, b: BookingDetails): Promise<'refunded' | 'refunding' | 'refund_failed'> {
  const finish = async (ok: boolean) => {
    const { error } = await admin.rpc('finish_trip_refund', { p_payment_intent: b.payment_intent, p_ok: ok });
    if (error) console.error('finish_trip_refund', b.booking_id, error.message);
  };
  try {
    const r = await stripe.refunds.create(
      { payment_intent: b.payment_intent!, reason: 'requested_by_customer', metadata: { kind: 'trip', booking_id: b.booking_id } },
      { idempotencyKey: `trip-refund-${b.booking_id}-${b.refund_attempts}` },
    );
    if (r.status === 'succeeded') {
      await finish(true);
      return 'refunded';
    }
    if (r.status === 'failed' || r.status === 'canceled') {
      await finish(false);
      return 'refund_failed';
    }
    return 'refunding'; // the webhook reports the outcome
  } catch (e) {
    if (e instanceof Stripe.errors.StripeError && e.code === 'charge_already_refunded') {
      await finish(true);
      return 'refunded';
    }
    console.error('refund', b.booking_id, e instanceof Error ? e.message : e);
    // Stripe answered no (for example too little money in the account), as opposed to not answering at all.
    if (e instanceof Stripe.errors.StripeInvalidRequestError) {
      await finish(false);
      return 'refund_failed';
    }
    return 'refunding';
  }
}
