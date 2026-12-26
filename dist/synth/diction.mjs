import { accentOf, isVowel, loadAccents } from './accent.mjs';

function marked(plain, k, yo) {
  const letter = plain[k];
  const value = yo
    ? letter === letter.toLowerCase()
      ? 'ё'
      : 'Ё'
    : letter.replace('ё', 'е').replace('Ё', 'Е') + '\u0301';
  return plain.slice(0, k) + value + plain.slice(k + 1);
}

// Keep occurrences separate: the same spelling can have different stresses
// within one sentence. Only confirmed edits are written back to the lyrics.
export function setupDiction($, getCustom) {
  const input = $('lyrics'),
    dialog = $('accentSheet'),
    words = $('accentWords'),
    choices = $('accentChoices');
  let parts = [],
    selected = -1,
    original = '';
  function render(i) {
    if (selected >= 0) parts[selected].button.setAttribute('aria-pressed', 'false');
    selected = i;
    const part = parts[i],
      { pos, source, word } = accentOf(part.value);
    part.button.setAttribute('aria-pressed', 'true');
    choices.replaceChildren();
    const plain = part.plain;
    for (let k = 0; k < plain.length; k++) {
      if (!isVowel(plain[k])) continue;
      const letter = plain[k].toLowerCase();
      for (const yo of 'её'.includes(letter) ? [false, true] : [false]) {
        const button = document.createElement('button');
        button.textContent = marked(plain, k, yo);
        button.setAttribute('aria-pressed', String(k === pos && yo === (word[k] === 'ё')));
        button.onclick = () => {
          part.value = button.textContent;
          part.button.textContent = part.value;
          part.button.classList.remove('guess');
          render(i);
          choices.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true });
        };
        choices.append(button);
      }
    }
    $('accentLabel').textContent =
      word +
      ' · ' +
      ({
        manual: 'вручную',
        guess: 'проверьте ударение',
        ё: 'по букве ё',
        dictionary: 'из словаря',
        hint: 'из словаря'
      }[source] || '');
  }
  $('accentOpen').onclick = async () => {
    original = input.value.normalize('NFC');
    parts = [];
    selected = -1;
    choices.replaceChildren();
    words.replaceChildren();
    $('accentLabel').textContent = 'Проверяю произношение…';
    $('accentDone').disabled = true;
    dialog.showModal();
    const available = await loadAccents();
    if (!dialog.open) return;
    const frag = document.createDocumentFragment();
    for (const match of original.matchAll(/\[[^\]]+\]|[а-яё\u0301]+/giu)) {
      const value = match[0],
        plain = value.replaceAll('\u0301', '');
      if (
        value[0] === '[' ||
        Object.hasOwn(getCustom(), plain.toLowerCase()) ||
        [...plain].filter(isVowel).length < 2
      )
        continue;
      const { pos, source, word } = accentOf(value),
        button = document.createElement('button'),
        i = parts.length;
      button.textContent = marked(plain, pos, word[pos] === 'ё');
      button.classList.toggle('guess', source === 'guess');
      button.onclick = () => render(i);
      parts.push({ value, plain, button, start: match.index, len: value.length });
      frag.append(button);
    }
    words.append(frag);
    $('accentHint').textContent = available
      ? 'Выберите слово, затем ударение. Подчёркнутые слова стоит проверить.'
      : 'Словарь не загрузился. Проверьте подсказки вручную.';
    if (!parts.length) {
      $('accentLabel').textContent = 'Введите русские слова с двумя или более гласными.';
      return;
    }
    render(0);
    $('accentDone').disabled = false;
  };
  $('accentDone').onclick = () => {
    let end = 0,
      result = '';
    for (const part of parts) {
      result += original.slice(end, part.start) + part.value;
      end = part.start + part.len;
    }
    input.value = result + original.slice(end);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    $('variantInfo').textContent = 'Чтобы применить ударения, создайте ноты заново.';
    dialog.close();
  };
  $('accentClose').onclick = () => dialog.close();
}
