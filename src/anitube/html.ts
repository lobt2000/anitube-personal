/** Null for a number that is no character. */
function fromCode(code: number): string | null {
  return code <= 0x10ffff ? String.fromCodePoint(code) : null;
}

export function decodeEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (entity, n) => fromCode(Number(n)) ?? entity)
    .replace(/&#x([0-9a-f]+);/gi, (entity, h) => fromCode(parseInt(h, 16)) ?? entity)
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    // Last, or "&amp;lt;" would be decoded twice.
    .replace(/&amp;/g, '&');
}

export function stripTags(input: string): string {
  return decodeEntities(input.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

export function absolutizeUrl(url: string, origin: string): string {
  if (!url) return url;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  if (url.startsWith('//')) return `https:${url}`;
  if (url.startsWith('/')) return `${origin}${url}`;
  return `${origin}/${url}`;
}

export function matchFirst(html: string, re: RegExp): string | null {
  const m = html.match(re);
  return m?.[1] ?? null;
}

export function matchAll(html: string, re: RegExp): string[] {
  const out: string[] = [];
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  const global = new RegExp(re.source, flags);
  let m: RegExpExecArray | null;
  while ((m = global.exec(html)) !== null) {
    if (m[1]) out.push(m[1]);
  }
  return out;
}