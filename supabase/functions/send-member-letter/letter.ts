// The member letter as plain text and as HTML. The administrator writes plain text in /admin; the HTML is made from it here,
// so that both versions of a mail always say the same thing. Everything written by hand is escaped.

export interface Letter {
  firstName: string;
  text: string;
  siteUrl: string;
  unsubscribe: string;
  /** The reader's membership has run out (a renewal reminder). */
  lapsed?: boolean;
}

const NAME = 'Almtuna Supporterförening';
const why = (lapsed?: boolean) => `Du får det här brevet för att du ${lapsed ? 'har varit' : 'är'} medlem i ${NAME} och har sagt ja till medlemsbrev.`;

export const letterText = ({ firstName, text, siteUrl, unsubscribe, lapsed }: Letter) => `Hej ${firstName}!

${text.trim()}

Hälsningar
${NAME}

--
${why(lapsed)} Vill du inte ha fler brev kan du säga nej här${lapsed ? '' : ' (du är fortfarande medlem)'}:
${unsubscribe}

Så hanterar vi dina uppgifter: ${siteUrl}/integritet/
`;

// Colours from src/styles/global.css. Mail programs need them written on every element.
const RED = '#c8102e';
const INK = '#16161a';
const MUTED = '#5d5d66';
const LINE = '#e4e2de';
const FONT = "font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const link = (url: string, label: string, color = RED) => `<a href="${escape(url)}" style="color:${color};text-decoration:underline">${escape(label)}</a>`;

const ONLY_URL = /^https?:\/\/\S+$/;
/** "Mer om matchen: https://..." where the words before the address are short enough to be the link. */
const LABELLED_URL = /^([^.!?:]{2,50}): (https?:\/\/\S+)$/;

/** Addresses inside a sentence become links, shown without https:// and the last slash. */
function inline(line: string): string {
  return line.split(/(https?:\/\/\S+)/).map((part, i) => {
    if (i % 2 === 0) return escape(part);
    const url = part.replace(/[.,;:!?)\]”"']+$/, '');
    return link(url, url.replace(/^https?:\/\//, '').replace(/\/$/, '')) + escape(part.slice(url.length));
  }).join('');
}

/** A short line right above a text, without a full stop or an address, is a heading. A title above a bare address is not: it is the link. */
const isHeading = (lines: string[]) =>
  lines.length > 1 && lines[0].length <= 60 && !/[.!:,]$|: |https?:\/\//.test(lines[0]) && !ONLY_URL.test(lines[1]);

function block(source: string): string {
  const lines = source.split('\n').map((l) => l.trim()).filter(Boolean);
  const heading = isHeading(lines) ? `<h2 style="margin:28px 0 6px;font-size:20px;line-height:1.3;font-weight:700;color:${INK}">${escape(lines.shift()!)}</h2>` : '';
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const labelled = lines[i].match(LABELLED_URL);
    if (labelled) out.push(link(labelled[2], labelled[1]));
    else if (i + 1 < lines.length && ONLY_URL.test(lines[i + 1]) && !/https?:\/\//.test(lines[i])) out.push(link(lines[++i], lines[i - 1]));
    else out.push(inline(lines[i]));
  }
  return `${heading}<p style="margin:0 0 16px">${out.join('<br>')}</p>`;
}

export function letterHtml({ firstName, text, siteUrl, unsubscribe, lapsed }: Letter): string {
  const blocks = text.replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n\s*/).map(block).join('\n');
  return `<!doctype html>
<html lang="sv">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${NAME}</title></head>
<body style="margin:0;padding:0;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;text-align:left">
<tr><td bgcolor="${RED}" style="padding:16px 20px;background:${RED};color:#ffffff;${FONT};font-size:20px;line-height:1.3;font-weight:800">${NAME}</td></tr>
<tr><td style="padding:24px 20px 8px;color:${INK};${FONT};font-size:16px;line-height:1.6">
<p style="margin:0 0 16px">Hej ${escape(firstName)}!</p>
${blocks}
<p style="margin:28px 0 16px">Hälsningar<br>${NAME}</p>
</td></tr>
<tr><td style="padding:16px 20px 32px;border-top:1px solid ${LINE};color:${MUTED};${FONT};font-size:14px;line-height:1.5">
<p style="margin:0 0 8px">${why(lapsed)}</p>
<p style="margin:0">${link(unsubscribe, 'Säg nej till fler brev', MUTED)}${lapsed ? '' : ' (du är fortfarande medlem)'}<br>${link(`${siteUrl}/integritet/`, 'Så hanterar vi dina uppgifter', MUTED)}</p>
</td></tr>
</table>
</td></tr></table>
</body>
</html>
`;
}
