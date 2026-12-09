// Membership runs per season, 1 July to 30 June. paid_season is the year the season starts (2026 = 2026/27).
export interface Member {
  id: string;
  confirm_token: string;
  first_name: string;
  last_name: string;
  email: string | null;
  paid_season: number | null;
  wants_mail: boolean;
  declined_mail: boolean;
  note: string | null;
  email_confirmed_at: string | null;
  confirmation_sent_at: string | null;
  created_at: string;
}

/** The season that is running on the given date, as its start year. July or later starts a new one. */
export const seasonStart = (d: Date = new Date()) => (d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1);

/** 2026 -> "2026/27" */
export const seasonLabel = (start: number) => `${start}/${String((start + 1) % 100).padStart(2, '0')}`;

/** Where a member stands with the e-mail confirmation. Someone who said no on paper is never mailed. */
export type MailStatus = 'unsent' | 'waiting' | 'confirmed' | 'declined' | 'noemail';

export const MAIL_STATUS_LABELS: Record<MailStatus, string> = {
  unsent: 'Inte skickad',
  waiting: 'Väntar på svar',
  confirmed: 'Bekräftad',
  declined: 'Sagt nej, inget mejl',
  noemail: 'Ingen e-post',
};

export const mailStatus = (m: Pick<Member, 'email' | 'email_confirmed_at' | 'confirmation_sent_at' | 'declined_mail'>): MailStatus => {
  if (!m.email) return 'noemail';
  if (m.email_confirmed_at) return 'confirmed';
  if (m.declined_mail) return 'declined';
  return m.confirmation_sent_at ? 'waiting' : 'unsent';
};

/** Neither yes nor no: "not asked" until a confirmation has been mailed, "no answer" after that. */
export const unansweredLabel = (m: Pick<Member, 'confirmation_sent_at'>) => (m.confirmation_sent_at ? 'Inget svar' : 'Inte tillfrågad');

export const mailChoice = (m: Pick<Member, 'wants_mail' | 'declined_mail' | 'confirmation_sent_at'>) =>
  m.wants_mail ? 'Ja' : m.declined_mail ? 'Nej' : unansweredLabel(m);

export const isActive = (m: Pick<Member, 'paid_season'>, now: Date = new Date()) => m.paid_season === seasonStart(now);
