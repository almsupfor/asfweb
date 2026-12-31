// The picture shown when a match page is shared, for example on Facebook. Drawn at build time from the result.
// No club badges: they belong to the clubs, and the site must not look like the club's own.
import type { APIRoute } from 'astro';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { fmtDay } from '../../data/matches';
import { playedMatches, type PlayedMatch } from '../../data/matchStats';

// The font comes with the project, so the picture looks the same whichever computer builds the site.
const font = (file: string) => join(process.cwd(), 'node_modules/@expo-google-fonts/open-sans', file);
const fontFiles = [font('800ExtraBold/OpenSans_800ExtraBold.ttf'), font('600SemiBold/OpenSans_600SemiBold.ttf')];

const RED = '#c8102e'; // --red-fill
const SOFT = '#ffe3e8'; // --on-red-soft
const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Breaks a list of names into lines of at most `max` characters. */
function lines(words: string[], max: number): string[] {
  const out: string[] = [];
  words.forEach((word, i) => {
    const part = i < words.length - 1 ? `${word},` : word;
    const last = out.at(-1);
    if (last !== undefined && last.length + part.length + 1 <= max) out[out.length - 1] = `${last} ${part}`;
    else out.push(part);
  });
  return out;
}

function draw(m: PlayedMatch): string {
  const { result } = m;
  const row = (team: string, score: number, won: boolean, y: number) => `
    <g fill="${won ? '#ffffff' : SOFT}" font-weight="800">
      <text x="72" y="${y}" font-size="${team.length > 16 ? 72 : 88}" letter-spacing="-2">${escape(team)}</text>
      <text x="1128" y="${y}" font-size="136" text-anchor="end" letter-spacing="-4">${score}</text>
    </g>`;
  const ending = result.ext === 'OT' ? ' · Efter förlängning' : result.ext === 'SO' ? ' · Efter straffar' : '';
  const scorers = m.players.filter((p) => p.g).map((p) => (p.g > 1 ? `${p.name} ${p.g}` : p.name));
  const scorerLines = scorers.length ? lines(['Almtunas mål: ' + scorers[0], ...scorers.slice(1)], 66).slice(0, 3) : [];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" font-family="Open Sans">
    <rect width="1200" height="630" fill="${RED}"/>
    <text x="72" y="88" font-size="30" font-weight="600" fill="${SOFT}">${escape(fmtDay(result.date) + (m.venue ? ` · ${m.venue}` : '') + ending)}</text>
    ${row(m.home, result.homeScore, result.homeScore > result.awayScore, 226)}
    ${row(m.away, result.awayScore, result.awayScore > result.homeScore, 366)}
    ${scorerLines.map((l, i) => `<text x="72" y="${440 + i * 40}" font-size="28" font-weight="600" fill="#ffffff">${escape(l)}</text>`).join('')}
    <text x="72" y="582" font-size="28" font-weight="800" fill="#ffffff">almtunasupporter.se</text>
  </svg>`;
}

export function getStaticPaths() {
  return playedMatches.map((m) => ({ params: { match: m.result.date }, props: { m } }));
}

export const GET: APIRoute<{ m: PlayedMatch }> = ({ props }) => {
  const png = new Resvg(draw(props.m), { font: { fontFiles, loadSystemFonts: false, defaultFontFamily: 'Open Sans' } }).render().asPng();
  return new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png' } });
};
