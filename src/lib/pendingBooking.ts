// Lets a visitor who left the payment page find the unpaid booking again. The secret link is kept in this browser only,
// for as long as the seats are held, and is dropped once the booking is paid, released or gone.
import { SUPABASE_KEY, SUPABASE_URL } from '../data/supabase';
import type { PaymentStatus } from './payment';
import { el } from './trips';

const KEY = 'obetalda-bokningar';
const KEEP_MS = 30 * 60_000; // the life of the payment page; keep /integritet in step

interface Pending {
  token: string;
  trip?: string; // unknown when the booking was opened through its link
  until: number;
}

function read(): Pending[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((p) => typeof p?.token === 'string' && p.until > Date.now()) : [];
  } catch {
    return [];
  }
}

// Storage can be blocked. The booking still works, it is just not remembered.
function write(list: Pending[]) {
  try {
    if (list.length > 0) localStorage.setItem(KEY, JSON.stringify(list));
    else localStorage.removeItem(KEY);
  } catch {}
}

export function rememberPending(token: string, trip?: string) {
  const list = read();
  if (!list.some((p) => p.token === token)) write([...list, { token, trip, until: Date.now() + KEEP_MS }]);
}

export const forgetPending = (token: string) => write(read().filter((p) => p.token !== token));

/** How long the seats are held, counting down. Only the browser that made the booking knows when it started; others get the general rule. */
export function holdText(token: string, onEnd: () => void): HTMLElement {
  const p = read().find((x) => x.token === token);
  if (!p?.trip) return el('span', {}, 'Platserna hålls i ungefär 30 minuter från att du anmälde dig.');
  const clock = new Date(p.until).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
  // Off, or a screen reader would read every second aloud.
  const left = el('span', { class: 'countdown', role: 'timer', 'aria-live': 'off' });
  const line = el('span', {}, `Betala senast kl. ${clock}. Tid kvar: `, left);
  const tick = () => {
    const s = Math.max(0, Math.ceil((p.until - Date.now()) / 1000));
    left.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    return s;
  };
  tick();
  const timer = setInterval(() => {
    if (!line.isConnected) clearInterval(timer);
    else if (tick() === 0) {
      clearInterval(timer);
      onEnd();
    }
  }, 1000);
  return line;
}

/** Fills the box with the visitor's unpaid bookings, on one trip or on all. Plain fetch, see bortaresor.astro. */
export async function showPending(box: HTMLElement, trip?: string) {
  write(read()); // clears what has run out
  const notices = await Promise.all(read().filter((p) => !trip || !p.trip || p.trip === trip).map(async ({ token }) => {
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/my_trip_booking`, {
        method: 'POST',
        headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_token: token }),
      });
      if (!res.ok) return null;
      const b = (await res.json()) as { status: PaymentStatus; title: string; passengers: number } | null;
      if (b?.status !== 'pending') {
        forgetPending(token);
        return null;
      }
      const notice = el('div', { class: 'notice prose pending-booking' },
        el('p', {}, el('strong', {}, 'Du har en obetald bokning'), ` på ${b.title} (${b.passengers} ${b.passengers === 1 ? 'person' : 'personer'}).`),
        el('p', {}, holdText(token, () => notice.remove())),
        el('a', { class: 'button', href: `/bortaresor/bokning/?kod=${encodeURIComponent(token)}` }, 'Fortsätt till bokningen'));
      return notice;
    } catch {
      return null;
    }
  }));
  box.replaceChildren(...notices.filter((n) => n !== null));
}
