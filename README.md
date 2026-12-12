# NihongoAI

Локальная школа японского для русскоязычного ученика. Стартовый маршрут восстанавливает знакомые темы после перерыва через короткие бытовые диалоги.

## Запуск

Требуется Node.js 24.13.1 или новее в ветке 24.x. Для запуска из исходников выполните:

```powershell
npm.cmd ci --ignore-scripts
node server.mjs
```

Откройте [http://127.0.0.1:4173](http://127.0.0.1:4173). В приложении доступны план занятия, три урока с подсказками преподавателя, входная диагностика, очередь ошибок и карточки FSRS. Для остановки нажмите **Ctrl+C**. История, расписание карточек и выбранное время занятия хранятся в `.local/progress.sqlite`. Готовая папка `dist` содержит зависимости и запускается командой `node server.mjs` без доступа к интернету.

Для личного доступа с телефона и компьютера доступны [PostgreSQL с HTTPS и локальный SQLite-профиль с голосовым Sensei](HOSTING.md).

В локальном SQLite-профиле можно подготовить текстовые карточки и оценивать их без подключения. [Офлайн-повторение](RELEASE.md#повторение-без-подключения).

## Локальный перевод фрагмента

Для оригинального фрагмента библиотеки с действующим допуском можно опубликовать проверенный перевод на русский. Команды читают реквизиты из файлов JSON в UTF-8 и работают с текущим локальным SQLite-профилем.

```powershell
node scripts/knowledge.mjs translation-status anchor.json
node scripts/knowledge.mjs translation-publish publish.json
node scripts/knowledge.mjs translation-export anchor.json
node scripts/knowledge.mjs translation-revoke revoke.json
```

Для просмотра и экспорта укажите в `anchor.json` поля `sourceId`, `position` и `fragmentSha256`. Для записи добавьте `sourceSha256`, `reviewRevision` и уникальный `requestId`, например UUID. В `expectedRevision` передайте поле `revision` из результата просмотра. Для первой публикации это `0`.

Для публикации укажите `author`, русский текст в поле `text`, право `rights` со значением `author-owned` или `translation-permitted`, основание в `rightsEvidence` и логическое `offlineAllowed`. Флаг `offlineAllowed: true` допускает сохранение перевода для чтения без подключения. Экспорт выводит действующую редакцию перевода в JSON.

## Локальная озвучка фрагмента

Для оригинального фрагмента библиотеки с действующим допуском можно опубликовать аудиозапись длиной до 75 секунд. Запись хранится в локальном профиле и воспроизводится при подключении к локальному серверу.

```powershell
node scripts/knowledge.mjs audio-status anchor.json
node scripts/knowledge.mjs audio-publish manifest.json recording.wav
node scripts/knowledge.mjs audio-revoke revoke.json
```

Для просмотра состояния укажите `sourceId`, `position` и `fragmentSha256`. Для публикации и отзыва добавьте `sourceSha256`, `reviewRevision` и уникальный `requestId`, например UUID. В `expectedRevision` передайте поле `revision` из результата просмотра. Перед первой публикацией это `0`.

Манифест публикации также содержит `transcript` с точным японским текстом оригинала, `author`, `label`, `kind` со значением `recording` или `synthetic`, `rights` со значением `author-owned` или `audio-permitted` и основание `rightsEvidence`. WAV PCM16, моно, 16 кГц принимается напрямую. Для MP3 и WAV с другими параметрами используется локальный FFmpeg из `NIHONGO_VOICE_FFMPEG` или `PATH`. Максимальный размер исходного файла составляет 64 МиБ.

## Проверки и сборка

```powershell
npm.cmd test
npm.cmd run build
```

Откройте каталог, который напечатал сборщик. По умолчанию это `dist`. Если он уже занят, новая копия появится рядом в `dist-…`. Перед первым запуском выполните там `node scripts/verify-build.mjs` и сверьте SHA-256 с журналом приёмки. Затем запустите `node server.mjs`. Для общего резерва истории и библиотеки SQLite выполните `node scripts/progress.mjs backup-all <новый каталог>`. Команда восстановления и инструкции по отдельному профилю — в [RELEASE.md](RELEASE.md). На macOS и Linux используется команда `npm`.

`npm.cmd run verify` запускает тесты и проверяет сборку во временной папке.

Для предварительной проверки APKG используйте `python scripts/anki_inspect.py <путь к .apkg>`. Нужны Python 3.11 или 3.12 и Node.js 24. Команда доступна из исходников и готовой сборки. Она выводит агрегированный отчёт об истории и совместимости шаблонов. [План импорта Anki](ANKI_IMPORT_PLAN.md).

## Документация

- [Цели и границы](GOALS.md)
- [Генплан](MASTER_PLAN.md), [поставки F1–F11](ROADMAP_DELIVERY.md) и [реестр требований](REQUIREMENTS.md)
- [Задачи и критерии](TASKS.md), [журнал работы](PROGRESS.md)
- [Учебная программа](CURRICULUM.md) и [источники](SOURCES.md)
- [Аналоги](COMPETITORS.md), [аудит доноров](LEGACY_AUDIT.md) и [архитектурные решения](ARCHITECTURE.md)
- [Приёмка и результаты](TESTING.md)
