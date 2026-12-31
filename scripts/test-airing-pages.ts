import assert from 'node:assert/strict';
import { pickAiringPage, sameTitle, searchName, titleKey } from '../src/anihub/titleKey';

const same = (a: string, b: string) => sameTitle(titleKey([a]), titleKey([b]));
assert.ok(same('Ван Піс / Великий куш', 'Ван Піс'));
assert.ok(same('Поза межами часу 2 сезон', 'Поза межами часу: Сезон 2'));
assert.ok(same('Перший орден (Сезон 2)', 'Перший орден 2'));
assert.ok(same('Гінтама', 'Ґінтама'));
assert.ok(!same('Поза межами часу', 'Поза межами часу: Сезон 2'));
assert.ok(!same('Клас убивць (1 сезон)', 'Клас убивць 2'));

assert.equal(searchName('Magic Knight Rayearth (2026)'), 'Magic Knight Rayearth');
assert.equal(searchName('Guangyin Zhi Wai 2'), 'Guangyin Zhi Wai');
assert.equal(searchName('Поза межами часу: Сезон 2'), 'Поза межами часу');
assert.equal(searchName('Ван Піс / Великий куш'), 'Ван Піс');
assert.equal(searchName('2'), '2');

/** «name current/total», as AniTube's search shows it. */
const page = (name: string, episodesCurrent: number, episodesTotal: number | null) => ({
  name,
  episodesCurrent,
  episodesTotal,
});
const pick = (names: string[], episode: number, ...results: ReturnType<typeof page>[]) =>
  pickAiringPage(names, episode, results)?.name ?? null;

// The name decides when it fits, whatever else was found.
assert.equal(
  pick(['Поза межами часу: Сезон 2', 'Guangyin Zhi Wai 2'], 29,
    page('Поза межами часу', 26, 26), page('Поза межами часу 2 сезон', 25, 52)),
  'Поза межами часу 2 сезон',
);
assert.equal(
  pick(['Безсмертний відступник'], 174, page('Безсмертний Відступник', 50, 76), page('Інше', 173, 200)),
  'Безсмертний Відступник',
);
// Another translation: the only series at this very episode.
assert.equal(pick(['Коло духів', 'Spirit Circle'], 8, page('Коло душ', 7, 18)), 'Коло душ');
assert.equal(
  pick(['Хован', 'Huo Wang'], 7, page('За межею реальності', 6, 18), page('Інфініті Надо (3 сезон)', 40, 40)),
  'За межею реальності',
);
// Finished, too far behind or ahead, another season, two that fit: no guess.
assert.equal(pick(['Х'], 13, page('А', 12, 12)), null);
assert.equal(pick(['Х'], 13, page('А', 2, 24)), null);
assert.equal(pick(['Х'], 3, page('А', 12, 24)), null);
assert.equal(pick(['Х'], 8, page('А 2 сезон', 7, 12)), null);
assert.equal(pick(['Х'], 8, page('А', 7, 12), page('Б', 8, 12)), null);
// A search that matched half of the site.
assert.equal(pick(['Х'], 8, page('А', 7, 12), ...Array.from({ length: 10 }, () => page('Б', 1, 1))), null);

console.log('ok: airing pages');
