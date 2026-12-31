// Shared helpers for the away-trip pages: types, Swedish formatting and error texts.

export interface Trip {
  id: string;
  title: string;
  trip_date: string; // YYYY-MM-DD
  departure_time: string | null; // HH:MM:SS
  departure_place: string | null;
  price_member: number;
  price_other: number;
  capacity: number;
  is_open: boolean;
  published: boolean;
  info: string | null;
  external_url: string | null; // external page where this trip's sign-up happens instead of the form
  online_payment?: boolean; // paid on the site when booking (Stripe), see lib/payment.ts
  cancel_hours?: number | null; // hours before departure the booker can still cancel; null = not at all
}

export interface Spots {
  trip_id: string;
  capacity: number;
  taken: number;
}

export const fmtTripDate = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export const fmtTripTime = (t: string | null) => (t ? t.slice(0, 5) : null);

export const kr = (n: number) => `${n} kr`;

/** The external sign-up link of a trip, or null unless it is an https address (database text is never trusted as a link). */
export const externalLink = (url: string | null | undefined): string | null => {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
};

/** Date, departure time and place of a trip on one line. */
export const tripWhen = (t: Trip) =>
  [fmtTripDate(t.trip_date), fmtTripTime(t.departure_time) && `avgång ${fmtTripTime(t.departure_time)}`, t.departure_place].filter(Boolean).join(' · ');

/** The call to action for a trip: the external sign-up link, the sign-up page, or the reason sign-up is not possible. */
export const tripAction = (t: Trip, full: boolean): HTMLElement => {
  const ext = externalLink(t.external_url);
  if (!t.is_open) return el('p', { class: 'trip-state' }, 'Anmälan är stängd');
  if (ext) return el('a', { class: 'button', href: ext, rel: 'noopener noreferrer' }, 'Anmäl dig via extern länk');
  if (full) return el('p', { class: 'trip-state' }, 'Fullt');
  return el('a', { class: 'button', href: `/bortaresor/anmalan/?resa=${t.id}` }, 'Till anmälan');
};

// The database raises short codes; these are the texts shown to visitors.
const ERRORS: Record<string, string> = {
  privacy_not_accepted: 'Du måste godkänna hur föreningen hanterar dina uppgifter.',
  invalid_email: 'Kontrollera e-postadressen.',
  invalid_phone: 'Kontrollera mobilnumret.',
  invalid_passengers: 'Lägg till minst en och högst åtta passagerare.',
  invalid_passenger: 'Fyll i för- och efternamn för alla passagerare.',
  invalid_name: 'Fyll i både förnamn och efternamn.',
  too_many_applications: 'Det går inte att ta emot fler anmälningar just nu. Mejla föreningen så hjälper vi dig.',
  trip_not_found: 'Resan hittades inte.',
  trip_over: 'Resan har redan avgått.',
  trip_closed: 'Anmälan är stängd för den här resan.',
  trip_full: 'Det finns inte tillräckligt många platser kvar.',
  wrong_payment_method: 'Resan har ändrats sedan du öppnade sidan. Ladda om sidan och försök igen.',
  payment_unavailable: 'Det går inte att betala just nu. Inget har dragits och platserna är inte bokade. Försök igen om en stund.',
  not_configured: 'Det går inte att betala på sajten just nu. Mejla föreningen så hjälper vi dig.',
  payment_in_progress: 'Betalningen är redan påbörjad eller klar. Vänta en stund och ladda om sidan.',
  not_pending: 'Betalningssidan har stängts. Ladda om sidan för att se vad som gäller för bokningen.',
  booking_not_found: 'Bokningen hittades inte.',
  cancel_too_late: 'Det är för sent att avboka. Mejla föreningen om något har hänt.',
  not_refundable: 'Bokningen är redan avbokad.',
};

export const errorText = (message: string | undefined) => {
  const code = Object.keys(ERRORS).find((c) => message?.includes(c));
  return code ? ERRORS[code] : 'Något gick fel. Försök igen om en stund, eller mejla föreningen.';
};

/** Tiny DOM helper so database text is always set as text, never as HTML. */
export const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, string>> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v !== undefined) node.setAttribute(k, v);
  for (const c of children) if (c) node.append(c);
  return node;
};
