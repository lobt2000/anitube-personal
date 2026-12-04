/** Smoke-test Jaccard / scoring helpers without RN runtime. */
function jaccard(a, b) {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  let inter = 0;
  for (const x of a) if (setB.has(x)) inter += 1;
  if (!inter) return 0;
  return inter / new Set([...a, ...b]).size;
}

function score(candidate, anchor, weight) {
  let s = 0;
  const jac = jaccard(candidate.categories, anchor.categories);
  if (jac > 0) s += jac * 10 * weight;
  const shared = candidate.translations.filter((t) =>
    anchor.translations.includes(t),
  ).length;
  s += Math.min(shared, 3) * 3 * weight;
  if (candidate.animeType && candidate.animeType === anchor.animeType) s += 1 * weight;
  if (
    candidate.completion &&
    candidate.completion === anchor.completion &&
    candidate.completion !== 'unknown'
  ) {
    s += 0.5 * weight;
  }
  return s;
}

const watching = {
  categories: ['Ісекай', 'Комедія', 'Фентезі'],
  translations: ['Рідний Голос'],
  animeType: 'ТБ',
  completion: 'ongoing',
};
const candidateGood = {
  categories: ['Ісекай', 'Пригоди', 'Фентезі'],
  translations: ['Рідний Голос', 'VRdub'],
  animeType: 'ТБ',
  completion: 'ongoing',
};
const candidateBad = {
  categories: ['Спорт'],
  translations: ['Other'],
  animeType: 'OVA',
  completion: 'complete',
};

const good = score(candidateGood, watching, 2);
const bad = score(candidateBad, watching, 2);
console.log(JSON.stringify({ good, bad, ok: good > bad && bad === 0 }, null, 2));
if (!(good > bad && bad === 0)) process.exit(1);
