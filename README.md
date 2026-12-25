# VocaFlow Studio 0.18

Рабочий браузерный синтезатор пения и редактор аудио. 

- CHiAKi DiffSinger v1.8.3: шесть ONNX-сетей, выполняемых в WebAssembly на устройстве.
- Автоматический синтез под инструментал, фонетика RU/EN/JP (японская кана/ромадзи), альтернативные мелодии; piano roll, выразительность, микшер.
- Экспорт WAV, MP3, MIDI, USTX, сохранение проекта. Существующий редактор записи доступен на editor.html.
- Первый синтез загружает примерно 380 МБ моделей из оригинального архива автора через диапазоны HTTPS. Каждый модельный файл проверяется по SHA-256. В случае ошибки загрузки можно выбрать официальный ZIP вручную. Пользовательское аудио и текст не загружаются на сервер.

## Мобильная студия

- Портрет: отдельные экраны текста, нот и микшера.
- Альбом: полноширинный piano roll, выдвижные панели, постоянный транспорт.
- Отдельные режимы прокрутки, перемещения и изменения длительности нот; масштабирование жестом.
- Проверено в Chrome на размерах 320×640, 360×800, 390×844, 800×360 и 844×390, включая синтез CHiAKi и редактирование нот. Физическое Android-устройство пока не проверено.

## Запуск локально

```bash
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

Перейдите по http://127.0.0.1:8080. Открывать index.html через file:// не рекомендуется: модульные воркеры и WebAssembly требуют HTTP(S). Статическая сборка готова для HTTPS-хостинга.

## Проверки

```bash
node tests/synth.test.mjs
for f in tests/*.cjs; do node "$f"; done
```

Проверены настоящий нейросинтез, изменение высоты, загрузка WAV, создание нот, WAV/MP3 и стереомикс в Chrome. На Android производительность зависит от памяти и процессора; полноценная фонетика всех языков, дополнительные voicebank'и, профессиональный GPU/серверный режим пока не реализованы.

## Credits and licenses
Vocal: **CHiAKi (DiffSinger) v1.8.3** · Suzukaze Chiaki; Artwork: shONe. [Официальный банк](https://huggingface.co/chiakic/chiaki-diffsinger), [условия использования](dist/synth/models/terms.txt). Модели не зеркалируются в этом репозитории. Вокодер Apache-2.0: [LICENSE](dist/synth/models/LICENSE), [NOTICE](dist/synth/models/NOTICE.txt).
ONNX Runtime Web 1.23.2 (MIT) — https://github.com/microsoft/onnxruntime; CMUdict (BSD-like) — https://github.com/cmusphinx/cmudict; MP3 encoder @breezystack/lamejs v1.2.7 (LGPL-3.0) — https://github.com/shijinyu/lamejs. Licenses are included beside their assets. Fonts: IBM Plex Sans, DM Mono (OFL).
 
Личные ранее загруженные треки и их копии исключены из переносимой версии. Архивы моделей приобретает само приложение из официального источника.

## GitHub Pages

Репозиторий содержит готовое статическое приложение в `dist/`. Если включить GitHub Pages для ветки main, каталог / (root), корневой index.html направит на студию. Настройка Pages не требуется для локального запуска.

Исходный код независимого модуля LAME: https://github.com/shijinyu/lamejs. Архив точной npm-поставки: https://registry.npmjs.org/@breezystack/lamejs/-/lamejs-1.2.7.tgz. Модуль не изменялся и может быть заменён пользователем. Полные тексты LGPL 3.0 и GPL 3.0 включены.
