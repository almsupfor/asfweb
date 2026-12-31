// Calls to the trip-payment edge function, which talks to Stripe. Used by the sign-up page, the booking page and /admin.
import { supabase } from './supabase';

export type PaymentStatus = 'manual' | 'pending' | 'paid' | 'refunding' | 'refunded' | 'refund_failed';

export const PAYMENT_LABELS: Record<PaymentStatus, string> = {
  manual: 'Betalas utanför sajten',
  pending: 'Väntar på betalning',
  paid: 'Betald',
  refunding: 'Återbetalning pågår',
  refunded: 'Återbetald',
  refund_failed: 'Återbetalning misslyckades',
};

/** Bookings in these states take up seats. A pending one only until its time runs out. */
export const holdsSeat = (b: { payment_status?: PaymentStatus; hold_expires_at?: string | null }) =>
  !b.payment_status || b.payment_status === 'manual' || b.payment_status === 'paid' ||
  (b.payment_status === 'pending' && !!b.hold_expires_at && new Date(b.hold_expires_at) > new Date());

export interface PaymentAnswer {
  url?: string;
  token?: string; // of a new booking
  status?: 'released' | 'refunded' | 'refunding' | 'refund_failed';
  sent?: number; // letters, and how many are left to send
  left?: number;
  error?: string; // a code for errorText()
}

export async function callPayment(body: Record<string, unknown>): Promise<PaymentAnswer> {
  const { data, error } = await supabase.functions.invoke('trip-payment', { body });
  if (!error) return data as PaymentAnswer;
  // For an answer such as 400 the code from the function is in the response itself.
  const answer = await (error.context as Response | undefined)?.json?.().catch(() => null);
  return { error: typeof answer?.error === 'string' ? answer.error : 'failed' };
}
