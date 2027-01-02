// The HTML version of the member letter. Nothing is sent.
import { letterHtml, letterText } from '../send-member-letter/letter.ts';

const make = (text: string, more = {}) =>
  letterHtml({ firstName: 'Kim', text, siteUrl: 'https://almtunasupporter.se', unsubscribe: 'https://almtunasupporter.se/medlem/avregistrera/?kod=abc', ...more });
const has = (html: string, part: string) => { if (!html.includes(part)) throw new Error(`Missing: ${part}\n${html}`); };
const hasNot = (html: string, part: string) => { if (html.includes(part)) throw new Error(`Should not be there: ${part}\n${html}`); };

Deno.test('a short line above a text is a heading, other lines are not', () => {
  const html = make('Hej och hå.\n\nNästa matcher\nOnsdag 6 januari kl 14:00: Visby/Roma HK–Almtuna IS\n\nVill du hjälpa till?\nSvara på mejlet.\n\nFredag kl 19:00: A–B\nLördag kl 15:00: C–D');
  has(html, '>Nästa matcher</h2>');
  has(html, '>Vill du hjälpa till?</h2>');
  hasNot(html, 'Hej och hå.</h2>');
  hasNot(html, 'A–B</h2>');
});

Deno.test('addresses become links with readable words', () => {
  const html = make('Senaste matchen\nVinst.\nMer om matchen: https://almtunasupporter.se/matcher/2026-12-29/\n\nAlmtuna i media\nFörsta (UNT, 2 jan)\nhttps://unt.se/a?b=1&c=2\n\nAndra (UNT, 1 jan)\nhttps://unt.se/b\n\nTipsa en vän. Det kostar 100 kr, och anmälan finns här: https://almtunasupporter.se/bli-medlem/.');
  has(html, '>Mer om matchen</a>');
  has(html, '>Almtuna i media</h2>');
  has(html, 'href="https://unt.se/a?b=1&#38;c=2"');
  has(html, 'href="https://unt.se/b" style="color:#c8102e;text-decoration:underline">Andra (UNT, 1 jan)</a>');
  hasNot(html, 'Andra (UNT, 1 jan)</h2>');
  has(html, '>almtunasupporter.se/bli-medlem</a>.');
});

Deno.test('what is written by hand cannot add HTML', () => {
  const html = make('<b>x</b>\n\nhttps://x.se/"onclick="y', { firstName: '<img src=x>' });
  hasNot(html, '<b>');
  hasNot(html, '<img');
  hasNot(html, '"onclick');
});

Deno.test('both versions have the personal link, and a lapsed member is not told to be a member', () => {
  const letter = { firstName: 'Kim', text: 'Text', siteUrl: 'https://almtunasupporter.se', unsubscribe: 'https://almtunasupporter.se/medlem/avregistrera/?kod=abc' };
  for (const version of [letterHtml, letterText]) {
    has(version(letter), 'kod=abc');
    has(version(letter), 'du är fortfarande medlem');
    has(version({ ...letter, lapsed: true }), 'har varit medlem');
    hasNot(version({ ...letter, lapsed: true }), 'du är fortfarande medlem');
  }
});
