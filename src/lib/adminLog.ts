// The log of what the administrators do (table admin_log, see supabase/migrations/add_admin_log.sql), in words.
import { seasonLabel, type Member } from './members';
import { fmtMeetingDay } from './meetings';

export interface LogEntry {
  id: number;
  at: string;
  admin_email: string;
  action: string; // '<table>.<insert|update|delete>', or one of the actions of log_admin_action()
  subject: string | null;
  details: {
    id?: string;
    fields?: string[]; // members: the changed fields, without values
    changed?: Record<string, [unknown, unknown]>; // old and new value
    text?: string;
    count?: number;
    kind?: string;
    status?: string;
  };
}

const FIELDS: Record<string, string> = {
  title: 'titel', trip_date: 'datum', departure_time: 'avgångstid', departure_place: 'avgångsplats', price_member: 'pris medlem', price_other: 'pris övriga',
  capacity: 'platser', is_open: 'öppen för anmälan', published: 'publicerad', info: 'information', external_url: 'extern länk', online_payment: 'betalning på sajten',
  cancel_hours: 'avbokning senast (timmar före)', kind: 'typ av möte', meeting_date: 'datum', meeting_time: 'tid', place: 'plats', notice_url: 'länk till kallelsen', note: 'anteckning',
  first_name: 'förnamn', last_name: 'efternamn', email: 'e-post', paid_season: 'betald säsong', wants_mail: 'vill ha brev', declined_mail: 'har sagt nej till brev',
};
const field = (key: string) => FIELDS[key] ?? key;
const value = (key: string, v: unknown) => {
  if (v === null || v === undefined || v === '') return 'tomt';
  if (typeof v === 'boolean') return v ? 'ja' : 'nej';
  if (key === 'paid_season') return seasonLabel(Number(v));
  if (/_date$/.test(key)) return fmtMeetingDay(String(v));
  if (/_time$/.test(key)) return String(v).slice(0, 5);
  return typeof v === 'number' ? String(v) : `”${v}”`;
};
const people = (n: number | undefined, one: string, many: string) => `${n ?? 0} ${n === 1 ? one : many}`;

/** What happened, as the end of a sentence that starts with who did it. */
export function describeEntry(e: LogEntry, members: Pick<Member, 'id' | 'first_name' | 'last_name'>[]): string {
  const d = e.details;
  const on = e.subject ? `”${e.subject}”` : '';
  const m = members.find((x) => x.id === d.id);
  // The log holds no names, so a member who has been deleted since can no longer be told apart.
  const member = m ? `medlemmen ${m.first_name} ${m.last_name}` : 'en medlem som inte finns kvar i registret';
  switch (e.action) {
    case 'trips.insert': return `skapade resan ${on}`;
    case 'trips.update': return `ändrade resan ${on}`;
    case 'trips.delete': return `tog bort resan ${on}`;
    case 'meetings.insert': return `skapade mötet ${on}`;
    case 'meetings.update': return `ändrade mötet ${on}`;
    case 'meetings.delete': return `tog bort mötet ${on}`;
    case 'bookings.update': return `markerade en anmälan till ${on} som ${d.changed?.paid?.[1] ? 'betald' : 'inte betald'}`;
    case 'bookings.delete': return `tog bort en anmälan till ${on}`;
    case 'members.insert': return `lade till ${member}`;
    case 'members.update': return `ändrade ${member}`;
    case 'members.delete': return 'tog bort en medlem ur registret';
    case 'member_applications.delete': return 'tog bort eller godkände en medlemsanmälan från sajten';
    case 'letter': return `skickade nyhetsbrevet ${on} till ${people(d.count, 'medlem', 'medlemmar')}`;
    case 'letter_failed': return `fick inte iväg nyhetsbrevet ${on} till ${people(d.count, 'medlem', 'medlemmar')}`;
    case 'confirmation': return `skickade bekräftelsemejl till ${people(d.count, 'medlem', 'medlemmar')}`;
    case 'trip_letter': return `mejlade ${people(d.count, 'bokning', 'bokningar')} på ${on}: ${d.kind === 'reminder' ? 'påminnelse' : 'resan blir av'}`;
    case 'refund': return `avbokade en bokning på ${on}${d.status === 'refund_failed' ? ', men återbetalningen gick inte igenom' : ''}`;
    case 'export': return `hämtade ut uppgifter: ${e.subject}`;
    default: return `${e.action} ${on}`.trim();
  }
}

/** The lines that unfold: what was changed, or the text of a letter. */
export function entryLines(e: LogEntry): string[] {
  const { changed, fields, text } = e.details;
  if (text) return [text];
  if (e.action === 'bookings.update') return [];
  const lines = Object.entries(changed ?? {}).map(([k, [from, to]]) => `${field(k)}: ${value(k, from)} → ${value(k, to)}`);
  const silent = (fields ?? []).filter((k) => !changed?.[k]).map(field);
  if (silent.length) lines.push(`Ändrade fält: ${silent.join(', ')}`);
  return lines.map((l) => l[0].toUpperCase() + l.slice(1));
}
