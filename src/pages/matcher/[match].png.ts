import type { APIRoute } from 'astro';
import { playedMatches, type PlayedMatch } from '../../data/matchStats';
import { matchImage } from '../../lib/matchImage';

export function getStaticPaths() {
  return playedMatches.herr.map((m) => ({ params: { match: m.result.date }, props: { m } }));
}

export const GET: APIRoute<{ m: PlayedMatch }> = ({ props }) => matchImage(props.m);
