// Lookup for zdarsch's MIT-licensed russian-stress-marker automaton.
// See ru-stress-LICENSE.txt. No word, filename or project data leaves this device.
const symbols = Array.from({ length: 256 }, (_, i) => (i >= 224 ? String.fromCharCode(i + 848) : ''));
const primary = new Set([144, 154, 157, 158, 159, 178, 179, 184, 186, 191]);
for (const [v, codes] of Object.entries({
  а: [129, 144],
  е: [131, 154, 184],
  и: [140, 157],
  о: [156, 158],
  у: [159, 161],
  ы: [165, 178],
  э: [188, 179],
  ю: [189, 186],
  я: [190, 191]
}))
  for (const code of codes) symbols[code] = v;
let transitions, loading;
const results = new Map();
export function installDictionary(buffer) {
  if (buffer.byteLength !== 721732) throw Error('Размер словаря не совпадает');
  const view = new DataView(buffer);
  transitions = new Uint32Array(buffer.byteLength / 4);
  for (let i = 0; i < transitions.length; i++) transitions[i] = view.getUint32(i * 4, true);
  results.clear();
}
export async function loadAccents() {
  if (transitions) return true;
  loading ??= fetch(new URL('ru-stress.bin', import.meta.url))
    .then(async (response) => {
      if (!response.ok) throw Error('Словарь недоступен');
      installDictionary(await response.arrayBuffer());
      return true;
    })
    .catch(() => {
      loading = null;
      return false;
    });
  return loading;
}
function lookup(word) {
  if (!transitions || word.length > 64) return null;
  if (results.has(word)) return results.get(word);
  let match = null,
    ambiguous = false;
  function walk(at, index, accent, yo) {
    if (ambiguous) return;
    for (let i = at; i < transitions.length; i++) {
      const edge = transitions[i],
        code = edge >>> 24;
      if (symbols[code] === word[index]) {
        const pos = primary.has(code) ? index : accent,
          y = code === 184 ? index : yo;
        if (index === word.length - 1) {
          if (edge & 1 && pos >= 0) {
            if (match && (match.pos !== pos || match.y !== y)) ambiguous = true;
            else match = { pos, y };
          }
        } else if ((edge & 0xffffff) >>> 2) walk((edge & 0xffffff) >>> 2, index + 1, pos, y);
      }
      if (edge & 2) break;
    }
  }
  walk(0, 0, -1, -1);
  if (results.size >= 4096) results.clear();
  results.set(word, ambiguous ? null : match);
  return results.get(word);
}
export const isVowel = (c) => !!c && 'аеёиоуыэюя'.includes(c.toLowerCase());
const hints = new Map();
for (const [i, list] of [
  'музыка музыки музыку песня песню небо ночью света солнце сердце голос море ветер счастье помни будет время утро воздух имя вместе тихо осень лето',
  'привет сегодня люблю любовь поёт пою поешь земля звезда дорога дороги мелодия теперь всегда спокойно скажи постой семья весна душа тебя меня моя мои твоя твои твое один она оно они одна уже назад вода огонь идти лететь гореть дышать хочу живу спасти могу молчи сиять мечта слова окно глаза рука прошу пойми поверь прости',
  'одинокий потерять молоко отпусти навсегда позови уходи улетай забери далеко тишина города небеса никогда почему красота высота глубина иногда отпускаю'
].entries())
  for (const w of list.split(' ')) hints.set(w, i);
export function accentOf(raw) {
  let word = raw.normalize('NFC').toLowerCase(),
    explicit = word.indexOf('\u0301') - 1;
  word = word.replaceAll('\u0301', '');
  const vowels = [];
  for (let i = 0; i < word.length; i++) if (isVowel(word[i])) vowels.push(i);
  if (isVowel(word[explicit])) return { word, pos: explicit, source: 'manual' };
  if (word.includes('ё')) return { word, pos: word.indexOf('ё'), source: 'ё' };
  if (['еще', 'елка', 'ежик', 'лед', 'мед', 'вперед', 'живешь'].includes(word)) {
    const pos = word.lastIndexOf('е');
    return { word: word.slice(0, pos) + 'ё' + word.slice(pos + 1), pos, source: 'hint' };
  }
  if (vowels.length < 2) return { word, pos: vowels[0] ?? -1, source: 'single' };
  const hit = lookup(word);
  if (hit)
    return {
      word: hit.y >= 0 ? word.slice(0, hit.y) + 'ё' + word.slice(hit.y + 1) : word,
      pos: hit.pos,
      source: 'dictionary'
    };
  const hint = hints.get(word);
  if (hint !== undefined && vowels[hint] != null) return { word, pos: vowels[hint], source: 'hint' };
  // An ambiguous adjective in -ее can also be a comparative. Prefer
  // the stem stress of the corresponding -ий adjective as a suggestion.
  // Keep the dotted underline so the singer can choose the other reading.
  if (word.endsWith('ее')) {
    const stem = word.slice(0, -2);
    const base = lookup(stem + 'ий');
    if (base && base.pos < stem.length) return { word, pos: base.pos, source: 'guess' };
  }
  const last = /(?:[аиыеяоу]ть(?:ся)?|[еи]шь|[аея]ла)$/.test(word);
  const fromEnd = last && !word.endsWith('ся') ? 1 : 2;
  return { word, pos: vowels.at(-fromEnd), source: 'guess' };
}
