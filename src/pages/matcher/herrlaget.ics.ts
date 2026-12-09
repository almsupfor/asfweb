// Calendar feed for the men's team, built from the same schedule as /matcher. Visitors can subscribe to it or download it.
import type { APIRoute } from 'astro';
import { schedule, matchesUpdated, type Match } from '../../data/matches';

// Rough length of a game including breaks, only used to give the calendar event an end time.
const GAME_MS = 2.5 * 60 * 60 * 1000;

const escapeText = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
const day = (date: string, addDays = 0) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + addDays * 864e5).toISOString().slice(0, 10).replace(/-/g, '');

// RFC 5545 allows at most 75 bytes per line; longer lines continue on the next one after a space.
function fold(line: string) {
  const encoder = new TextEncoder();
  let out = '';
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) {
      out += '\r\n ';
      size = 1;
    }
    out += char;
    size += bytes;
  }
  return out;
}

function event(m: Match, updated: number) {
  const known = m.timeKnown && m.start;
  const notes = [m.kind === 'training' ? 'Träningsmatch.' : '', known ? '' : 'Starttiden är inte fastställd.', 'Tider kan ändras.'];
  return [
    'BEGIN:VEVENT',
    // One game per day, so the date identifies the game and a changed time updates the same event.
    `UID:herr-${m.date}@almtunasupporter.se`,
    `DTSTAMP:${stamp(updated)}`,
    ...(known
      ? [`DTSTART:${stamp(Date.parse(m.start!))}`, `DTEND:${stamp(Date.parse(m.start!) + GAME_MS)}`]
      : [`DTSTART;VALUE=DATE:${day(m.date)}`, `DTEND;VALUE=DATE:${day(m.date, 1)}`]),
    `SUMMARY:${escapeText(`${m.home} – ${m.away}`)}`,
    ...(m.venue ? [`LOCATION:${escapeText(m.venue)}`] : []),
    `DESCRIPTION:${escapeText(notes.filter(Boolean).join(' '))}`,
    'END:VEVENT',
  ];
}

export const GET: APIRoute = () => {
  const updated = matchesUpdated ? Date.parse(matchesUpdated) : Date.now();
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Almtuna Supporterforening//almtunasupporter.se//SV',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Almtuna herrlaget',
    'REFRESH-INTERVAL;VALUE=DURATION:PT12H',
    'X-PUBLISHED-TTL:PT12H',
    ...schedule.flatMap((m) => event(m, updated)),
    'END:VCALENDAR',
  ];
  return new Response(lines.map(fold).join('\r\n') + '\r\n', { headers: { 'content-type': 'text/calendar; charset=utf-8' } });
};
