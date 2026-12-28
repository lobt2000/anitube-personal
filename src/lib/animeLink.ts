/**
 * What was typed into the search box, when it is a link rather than a name:
 * the link with its scheme, else null.
 */
export function asLink(input: string): string | null {
  const text = input.trim();
  if (/\s/.test(text)) return null;
  if (/^https?:\/\//i.test(text)) return text;
  // Copied without the scheme.
  if (/^(www\.)?anitube\.in\.ua\//i.test(text)) return `https://${text}`;
  return null;
}
