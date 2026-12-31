// Sitemap built from the page files, so a new page is included without any extra step.
import type { APIRoute } from 'astro';
import { lagen } from '../data/lagen';
import { playedMatches } from '../data/matchStats';

// Pages that search engines should not list: errors, admin, and pages only reached through a link with an id or token.
const HIDDEN = ['/404', '/admin', '/medlem/bekrafta', '/medlem/avregistrera', '/bortaresor/anmalan', '/bortaresor/bokning'];

export const GET: APIRoute = ({ site }) => {
  const fixed = Object.keys(import.meta.glob('./**/*.astro'))
    .filter((file) => !file.includes('['))
    .map((file) => file.slice(1).replace(/(\/index)?\.astro$/, '') || '/')
    .filter((path) => !HIDDEN.includes(path));
  // The [lag] pages: every team except the men's team, which has the plain addresses.
  const teams = lagen.filter((l) => l.key !== 'herr').flatMap((l) => [l.href, l.matcher]);
  const urls = [...fixed, ...teams, ...Object.values(playedMatches).flat().map((m) => m.href)]
    .sort()
    .map((path) => `  <url><loc>${new URL(path === '/' ? path : `${path}/`, site)}</loc></url>`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
};
