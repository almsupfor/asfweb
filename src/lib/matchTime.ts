// The site is rebuilt only a few times a day, so a match listed as coming may have started. These run in the browser.
// Same rule as upcoming() in data/matches.ts: with a known time a match counts until it starts, otherwise through its day.

const started = (el: HTMLElement) => {
  const { start, day } = el.dataset;
  if (start) return Date.parse(start) <= Date.now();
  return day! < new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
};

/** Lists: remove the matches that have started. */
export function dropStarted() {
  document.querySelectorAll<HTMLElement>('[data-day]').forEach((el) => started(el) && el.remove());
}

/** Single cards: each parent holds a few candidates, only the first visible. Show the first that has not started. */
export function showFirstComing() {
  const parents = new Set([...document.querySelectorAll<HTMLElement>('[data-day]')].map((el) => el.parentElement!));
  parents.forEach((parent) => {
    const candidates = [...parent.querySelectorAll<HTMLElement>(':scope > [data-day]')];
    const next = candidates.find((el) => !started(el));
    candidates.forEach((el) => (el.hidden = el !== next));
    if (!next && parent.id === 'next-away') parent.hidden = true;
  });
}
