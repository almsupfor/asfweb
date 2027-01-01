// Sends a membership letter, one personal mail per member, each with its own "no more letters" link. Admin-only: the caller's
// login is checked with am_i_admin(). Secrets (set with `supabase secrets set`): RESEND_API_KEY, and optionally MAIL_FROM,
// REPLY_TO, SITE_URL. SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// Request body: { subject, text, ids?: string[], test?: boolean, season?: number }
//   test: true  -> one mail to the caller's own address with a dummy link; nothing else is touched.
//   otherwise   -> the members in `ids` (at most MAX_PER_CALL per call; the admin page sends the list in chunks).
//   season: the paid season of the recipients. Only the running season (default) or the one before it (a renewal reminder).
// Whatever ids the caller sends, only members whose paid season matches, who have said yes to letters, have not unsubscribed
// and have an address are mailed.
import { createClient } from 'npm:@supabase/supabase-js@2';

const SITE_URL = Deno.env.get('SITE_URL') ?? 'https://almtunasupporter.se';
const MAIL_FROM = Deno.env.get('MAIL_FROM') ?? 'Almtuna Supporterförening <medlem@almtunasupporter.se>';
const REPLY_TO = Deno.env.get('REPLY_TO') ?? 'almtunasupporter@gmail.com';
const MAX_PER_CALL = 40;
const MAX_SUBJECT = 150;
const MAX_TEXT = 10000;

const cors = {
  'Access-Control-Allow-Origin': SITE_URL,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

/** Membership runs 1 July to 30 June; paid_season is the year the season starts. Same rule as src/lib/members.ts. */
const currentSeason = (d = new Date()) => (d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1);

const unsubscribeLink = (token: string) => `${SITE_URL}/medlem/avregistrera/?kod=${token}`;

const letter = (firstName: string, text: string, token: string, lapsed = false) => `Hej ${firstName}!

${text.trim()}

Hälsningar
Almtuna Supporterförening

--
Du får det här brevet för att du ${lapsed ? 'har varit' : 'är'} medlem i Almtuna Supporterförening och har sagt ja till medlemsbrev. Vill du inte ha fler brev kan du säga nej här${lapsed ? '' : ' (du är fortfarande medlem)'}:
${unsubscribeLink(token)}

Så hanterar vi dina uppgifter: ${SITE_URL}/integritet/
`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);

  const auth = req.headers.get('Authorization') ?? '';
  const asCaller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: isAdmin } = await asCaller.rpc('am_i_admin');
  if (isAdmin !== true) return json({ error: 'forbidden' }, 403);

  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey) return json({ error: 'not_configured' }, 503);

  let subject = '';
  let text = '';
  let ids: string[] = [];
  let test = false;
  let season = currentSeason();
  try {
    const parsed = await req.json();
    // A subject is one line: line breaks in it could be used to inject headers.
    subject = typeof parsed?.subject === 'string' ? parsed.subject.replace(/[\r\n]+/g, ' ').trim() : '';
    text = typeof parsed?.text === 'string' ? parsed.text : '';
    ids = Array.isArray(parsed?.ids) ? parsed.ids.filter((x: unknown) => typeof x === 'string') : [];
    test = parsed?.test === true;
    if (parsed?.season !== undefined) season = Number(parsed.season);
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  if (season !== currentSeason() && season !== currentSeason() - 1) return json({ error: 'bad_season' }, 400);
  const lapsed = season < currentSeason();
  if (!subject || !text.trim()) return json({ error: 'empty' }, 400);
  if (subject.length > MAX_SUBJECT || text.length > MAX_TEXT) return json({ error: 'too_long' }, 400);

  const send = (to: string, subj: string, body: string, token: string) =>
    fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: MAIL_FROM,
        to: [to],
        reply_to: REPLY_TO,
        subject: subj,
        text: body,
        headers: { 'List-Unsubscribe': `<${unsubscribeLink(token)}>` },
      }),
    });

  if (test) {
    const { data: u } = await asCaller.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
    const to = u?.user?.email;
    if (!to) return json({ error: 'no_address' }, 400);
    // The dummy token matches nobody, so the link in a test mail shows "link does not match" and changes nothing.
    const dummy = '00000000-0000-0000-0000-000000000000';
    const res = await send(to, `[Test] ${subject}`, letter('Förnamn', text, dummy, lapsed), dummy);
    return res.ok ? json({ sent: 1, failed: [] }) : json({ sent: 0, failed: [{ id: 'test', email: to }] });
  }

  if (ids.length === 0) return json({ error: 'no_ids' }, 400);
  if (ids.length > MAX_PER_CALL) return json({ error: 'too_many', max: MAX_PER_CALL }, 400);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: members, error } = await admin
    .from('members')
    .select('id, first_name, email, confirm_token')
    .in('id', ids)
    .eq('paid_season', season)
    .eq('wants_mail', true)
    .eq('declined_mail', false)
    .not('email', 'is', null);
  if (error) return json({ error: 'db' }, 500);

  // Logged before the first mail goes out, so that a letter cannot leave without a trace if the call is cut off.
  const log = async (action: string, count: number) => {
    const { error: logError } = await asCaller.rpc('log_admin_action', { p_action: action, p_subject: subject, p_details: { count, text, season } });
    if (logError) console.error('log', logError.message);
  };
  if (members?.length) await log('letter', members.length);

  let sent = 0;
  const failed: { id: string; email: string }[] = [];
  const done: string[] = [];
  for (const m of members ?? []) {
    try {
      const res = await send(m.email, subject, letter(m.first_name, text, m.confirm_token, lapsed), m.confirm_token);
      if (res.ok) {
        sent++;
        done.push(m.id);
      } else {
        failed.push({ id: m.id, email: m.email });
      }
    } catch {
      failed.push({ id: m.id, email: m.email });
    }
    await new Promise((r) => setTimeout(r, 600)); // stay under Resend's request rate limit
  }
  if (failed.length) await log('letter_failed', failed.length);
  // `done` lets the admin page skip these if it has to run the same letter again after a failure.
  return json({ sent, failed, done });
});
