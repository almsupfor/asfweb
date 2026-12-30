// Messages from Stripe about payments and refunds of away trips. Stripe may send the same message several times and in any order,
// and tries again for up to three days unless it gets a 2xx answer. Every step here is therefore safe to repeat.
// Register these events in Stripe: checkout.session.completed, checkout.session.async_payment_succeeded,
// checkout.session.async_payment_failed, checkout.session.expired, charge.refunded, refund.updated, refund.failed.
import Stripe from 'npm:stripe@23.4.0';
import { type BookingDetails, confirmationText, db, mailSubject, sendMail, stripeClient } from '../_shared/trip-payment.ts';

const crypto = Stripe.createSubtleCryptoProvider();
const idOf = (x: string | { id: string } | null | undefined) => (typeof x === 'string' ? x : x?.id ?? null);

export async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('method', { status: 405 });
  const stripe = stripeClient();
  const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  if (!stripe || !secret) return new Response('not configured', { status: 503 });

  let event: Stripe.Event;
  try {
    // The signature proves that the message is from Stripe. It is made on the exact bytes, so the body is read as text.
    event = await stripe.webhooks.constructEventAsync(await req.text(), req.headers.get('Stripe-Signature') ?? '', secret, undefined, crypto);
  } catch {
    return new Response('bad signature', { status: 400 });
  }

  try {
    await handle(stripe, event);
    return new Response('ok');
  } catch (e) {
    console.error(event.type, event.id, e instanceof Error ? e.message : e);
    return new Response('failed', { status: 500 }); // Stripe tries again
  }
}

async function handle(stripe: Stripe, event: Stripe.Event) {
  const admin = db();
  const call = async <T>(fn: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data as T;
  };

  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const s = event.data.object;
      const bookingId = s.metadata?.booking_id;
      // Other payments in the same Stripe account are none of our business. 'unpaid' means that the money comes later.
      if (s.metadata?.kind !== 'trip' || !bookingId || s.payment_status !== 'paid') return;
      const intent = idOf(s.payment_intent);
      if (!intent) throw new Error('no payment intent');

      if (!(await call<boolean>('confirm_trip_payment', { p_booking_id: bookingId, p_payment_intent: intent }))) {
        // Paid, but the booking is gone. Should not happen, but nobody may lose money if it does.
        console.error('payment without booking, refunding', bookingId, intent);
        try {
          await stripe.refunds.create({ payment_intent: intent }, { idempotencyKey: `trip-orphan-${intent}` });
        } catch (e) {
          if (!(e instanceof Stripe.errors.StripeError && e.code === 'charge_already_refunded')) throw e;
        }
        return;
      }

      const b = await call<BookingDetails>('get_trip_payment', { p_booking_id: bookingId });
      if (b.status !== 'paid' || b.confirmation_sent_at) return;
      const mail = await sendMail(b.email, mailSubject('Bokningsbekräftelse', b), confirmationText(b), `trip-confirmation-${b.booking_id}`);
      if (mail === 'retry') throw new Error('confirmation not sent');
      if (mail === 'sent') await call('set_trip_confirmation_sent', { p_booking_id: bookingId });
      else console.error('confirmation rejected', bookingId); // shown in /admin as not sent
      return;
    }

    case 'checkout.session.expired':
    case 'checkout.session.async_payment_failed': {
      const s = event.data.object;
      if (s.metadata?.kind === 'trip' && s.metadata.booking_id) await call('release_trip_booking', { p_booking_id: s.metadata.booking_id });
      return;
    }

    // Also covers refunds made by hand in Stripe's dashboard. charge.refunded is true only when the whole amount is repaid.
    case 'charge.refunded': {
      const c = event.data.object;
      const intent = idOf(c.payment_intent);
      if (c.refunded && intent) await call('finish_trip_refund', { p_payment_intent: intent, p_ok: true });
      return;
    }

    case 'refund.updated':
    case 'refund.failed': {
      const r = event.data.object;
      const intent = idOf(r.payment_intent);
      if (!intent) return;
      if (r.status === 'failed' || r.status === 'canceled') await call('finish_trip_refund', { p_payment_intent: intent, p_ok: false });
      // Our own refunds are always for the whole amount; one made by hand may be a part of it, see charge.refunded.
      else if (r.status === 'succeeded' && r.metadata?.kind === 'trip') await call('finish_trip_refund', { p_payment_intent: intent, p_ok: true });
      return;
    }
  }
}
