/**
 * Ukrainian alphabetical order. One shared collator: `localeCompare(b, 'uk')`
 * sets up locale data on every call, which adds up in large sorts.
 */
const ukCollator = new Intl.Collator('uk');

export function compareUk(a: string, b: string): number {
  return ukCollator.compare(a, b);
}
