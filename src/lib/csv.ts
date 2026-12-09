// One cell of the CSV files exported from /admin (semicolon-separated, opened in Excel).
export const csvCell = (value: string | number | null) => {
  let text = String(value ?? '');
  // Excel runs a cell that starts like a formula, and names and addresses come from the public sign-up form,
  // so such text gets a leading apostrophe. A plain phone number such as "+46 70 123 45 67" is left as it is.
  if (/^[=+\-@\t\r]/.test(text) && !/^\+[\d ]+$/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};
