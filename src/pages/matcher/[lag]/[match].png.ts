import type { APIRoute } from 'astro';
import { playedMatches, type PlayedMatch } from '../../../data/matchStats';
import { matchImage } from '../../../lib/matchImage';
import { lagen } from '../../../data/lagen';

// The other teams' matches; the men's are in the folder above.
export function getStaticPaths() {
  return lagen
    .filter((l) => l.key !== 'herr')
    .flatMap((l) => playedMatches[l.key].map((m) => ({ params: { lag: l.matcher.split('/').pop(), match: m.result.date }, props: { m } })));
}

export const GET: APIRoute<{ m: PlayedMatch }> = ({ props }) => matchImage(props.m);
