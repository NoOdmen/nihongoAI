# Источники и проверка материалов

## Редактируемые оригиналы Word

Сверены издательские записи и SHA-256 восьми сохранённых файлов `.docx`. Локальные копии находятся в `.local/reference-docx`. Статусы из прежней описи ниже относятся к её исходным путям, имена копий здесь приведены отдельно.

- **Emiko Konomi, Beginning Japanese for Professionals.** Три книги для начинающих, уроки 0–10. Portland State University указывает редактируемое издание Word и лицензию CC BY-NC 4.0. Файлы получены из открытого репозитория eCampusOntario. Для использования по лицензии требуются некоммерческая цель, атрибуция и указание изменений при адаптации. [Издание Portland State University](https://pdxscholar.library.pdx.edu/pdxopen/6/) · [Книга 1](https://openlibrary-repo.ecampusontario.ca/jspui/handle/123456789/807) · [Книга 2](https://openlibrary-repo.ecampusontario.ca/jspui/handle/123456789/808) · [Книга 3](https://openlibrary-repo.ecampusontario.ca/jspui/handle/123456789/809) · [Лицензия](https://creativecommons.org/licenses/by-nc/4.0/).
  - `Konomi_Book_1.docx` · `b2a64335b7044b230715fcd794fdb44121cc487a5c17dfc14d1820f536ea57a5`
  - `Konomi_Book_2.docx` · `397b1e41df9216dccb6368b6757979a0b9023e9c6340015367845114362964b6`
  - `Konomi_Book_3_2019.docx` · `1b370eb2eb23683ebda8e2dbf3de0ed8182ffd73be4ca53c6b5fd9d82b9703cf`. Внутренний титул указывает на **Book 2**, а блок сравнения повторяет второй том. Повторная загрузка из eCampusOntario 12 декабря 2026 года дала тот же SHA-256. Копия остаётся в карантине. Официальная страница PDXScholar подтверждает уроки 9–10 и указывает отдельный Word. При проверке этот файл вернул HTTP 403. Веб-издание доступно для сверки содержания. [Издание Book 3](https://pdxscholar.library.pdx.edu/pdxopen/22/) · [Запись eCampusOntario](https://openlibrary-repo.ecampusontario.ca/jspui/handle/123456789/809) · [Веб-издание](https://pdx.pressbooks.pub/beginningjapanese3/).
- **The Japan Foundation, Irodori Grammar Worksheets.** Издатель публикует грамматические тетради от Starter до Pre-Intermediate и книгу с ответами в Word. Выбраны варианты тетрадей без фуриганы. Условия сайта разрешают личное хранение и учебное использование, а для публикации производных материалов устанавливают отдельные требования. Файлы подобраны для локальной сверки с курсом Irodori. [Файлы издателя](https://www.irodori.jpf.go.jp/resources.html) · [Условия использования](https://www.irodori.jpf.go.jp/en/privacy.html).
  - `Irodori_Grammar_Worksheets_NoRuby_X.docx` · `a57ec24f8132e0d9bf9d1f07724341fff98dbbb65e5734813f3d982ec807d0a7`
  - `Irodori_Grammar_Worksheets_NoRuby_Y.docx` · `b80dd123ea87d424c39cf54159f38752fb4a9f6b3237486a0a1a4df278ee167d`
  - `Irodori_Grammar_Worksheets_NoRuby_Z.docx` · `ce6c5a30fdca9c40b4a979516527ad568791e1ee63f659b4f262074c66bb9fc4`
  - `Irodori_Grammar_Worksheets_NoRuby_ZZ.docx` · `c5b2ac85947064efb1e94f2a4868721d43e7147b7fd76fd3597d5e6140e1df6a`
  - `Irodori_Grammar_Worksheets_Answer.docx` · `229741f3b62b49dedba757ce958dd288df3ea70ad38c4e4f02a459bc0bf4f18d`

Первые разделы остаются в отдельном профиле `.local/reference-docx-chapters`. У Emiko Konomi, Book 1, это абзацы 1415–1418 раздела о знакомстве и визитках. В тетради Irodori Starter это абзацы 14–29 первой части урока 3 по именным предложениям, с одним готовым примером и заданиями. В карте N5 ведут ссылки на исходные абзацы 1417 и 15. [Издание Konomi](https://pdxscholar.library.pdx.edu/pdxopen/6/) · [Лицензия Konomi](https://creativecommons.org/licenses/by-nc/4.0/) · [Тетради Irodori](https://www.irodori.jpf.go.jp/resources.html) · [Условия Irodori](https://www.irodori.jpf.go.jp/en/privacy.html).

### Допуск фрагментов для восстановления тем Minna 1–12

В профиле `.local/reference-docx-coverage` доступны 20 разделов из четырёх Word-файлов. Это 124 извлечённых абзаца и 13 ссылок из карты N5, включая два раздела об указательных словах, привязанных к теме «Предметы и принадлежность». Реестр фиксирует исходные SHA-256, диапазоны абзацев, атрибуцию и хеш каждой позиции, на которую ведёт карта. Word и извлечённый текст хранятся в локальном профиле. У Konomi условия CC BY-NC 4.0 допускают некоммерческое использование с атрибуцией и указанием изменений. Допуск Irodori применён для индивидуального хранения и обучения. [Точные диапазоны и позиции](knowledge/reference-docx-coverage.json) · [Konomi Book 1](https://pdxscholar.library.pdx.edu/pdxopen/6/) · [Konomi Book 2](https://pdxscholar.library.pdx.edu/pdxopen/17/) · [Условия Irodori](https://www.irodori.jpf.go.jp/en/privacy.html).

В отдельной копии `.local/reference-docx-minna` сохранены 13 прежних ссылок и добавлены три. Для темы принадлежности принятый абзац 1816 Konomi Book 1 показывает вопрос о владельце. Для темы места, происхождения и цены абзац 1815 показывает вопрос о происхождении, а уже допущенный абзац 1558 Word-тетради Irodori Starter привязан как пример вопроса о цене. Первые две новые позиции внесены в реестр. Для третьей можно повторить импорт привязки с парой `n5-place-origin-and-price` / `grammar`, используя существующие хеш и атрибуцию абзаца. [Реестр Word](knowledge/reference-docx-coverage.json) · [Как открыть профиль](MINNA_RECOVERY.md#материалы-для-тем-2-и-3).

В `.local/reference-docx-minna-4-6` пять дополнительных ссылок используют существующий локальный допуск. Ниже указаны позиции для повторного импорта привязок. Исходные SHA-256 и атрибуция Konomi Book 2 и Irodori Starter сохранены в реестре. [Запуск профиля](MINNA_RECOVERY.md#материалы-для-тем-46) · [Реестр Word](knowledge/reference-docx-coverage.json).

| Источник | Тема и навык | Абзац | SHA-256 фрагмента |
|---|---|---:|---|
| Konomi Book 2 | `n5-time-and-polite-verbs` / `grammar` | 1556 | `632b8e6dc52aa0aeb247f3437ff715e88ff9ddf2720be2f657a8764fd19a549f` |
| Konomi Book 2 | `n5-travel-and-companions` / `reading` | 1928 | `213f167279cf0d71c6f5f8ced3ae96aca66fc083aaff14e455888fedefee0f3f` |
| Irodori Starter | `n5-travel-and-companions` / `grammar` | 1166 | `6fc38ff2875356e1d2f0c62268e1d1396dc965e76cb07efe2853f2e6436e513b` |
| Irodori Starter | `n5-actions-and-invitations` / `grammar` | 1115 | `e012d99ea6da66cff8c3cc84b6421faa596ed313056d4592c04b1be5c0db85e3` |
| Irodori Starter | `n5-actions-and-invitations` / `grammar` | 1116 | `add3ef7b351855840b81f678ac017a2e628b50799a80c6985de41e3b67e32fc4` |

В `.local/reference-docx-minna-7-9` семь ссылок используют уже допущенные диапазоны Irodori Starter и Elementary 1. Исходные SHA-256 и атрибуция указаны в реестре. [Запуск профиля](MINNA_RECOVERY.md#материалы-для-тем-79) · [Реестр Word](knowledge/reference-docx-coverage.json).

| Источник | Тема и навык | Абзац | SHA-256 фрагмента |
|---|---|---:|---|
| Irodori Elementary 1 | `n5-means-and-giving` / `reading` | 1948 | `c5dd1cee642755087701dc2443764137f85d8e07b54865d1a4e60b06ff1a5a28` |
| Irodori Starter | `n5-adjective-description` / `grammar` | 1429 | `e8473ce4a554fe125056923cb7e0b373842116f57b3502508d6a3a0e408c5b5d` |
| Irodori Starter | `n5-adjective-description` / `grammar` | 1430 | `2b1acfb89a2e2e9d68d1e81bc1bb09d0e821a28410c5a00a7d1ddc8f6afa91d3` |
| Irodori Starter | `n5-adjective-description` / `grammar` | 1432 | `96afef5d660f00fab8e831899955b434d87253c72a2d2431931c21a0f165d865` |
| Irodori Starter | `n5-adjective-description` / `grammar` | 1433 | `54bcd4bf1822bdf332f982b5fcd5f1fac434002df6ff9732d31f0bb50669b844` |
| Irodori Starter | `n5-preferences-understanding-and-reasons` / `reading` | 984 | `18c7123c7dfc6a48398b5f43540e358e8c0ab4b6ef8e523037532d0c9e6ef07c` |
| Irodori Starter | `n5-preferences-understanding-and-reasons` / `reading` | 987 | `7deed437a934b250c9be8337760d0efe31c0a695e7bc2110b858f91e834ab1fe` |

В накопительной копии `.local/reference-docx-minna-10-12` 32 ссылки. Четыре новые используют допуск Konomi Book 2 и Irodori Elementary 1. Для остальных форм тем 10–12 в карте указаны внешние справки. [Запуск профиля](MINNA_RECOVERY.md#материалы-для-тем-1012) · [Реестр Word](knowledge/reference-docx-coverage.json).

| Источник | Тема и навык | Абзац | SHA-256 фрагмента |
|---|---|---:|---|
| Konomi Book 2 | `n5-quantity-duration-frequency` / `reading` | 1931 | `5741349a3f9584057ccd0cfeca62e702ffcf2a04fd6de7eb33860b1cbe0612e4` |
| Irodori Elementary 1 | `n5-past-descriptions-and-comparison` / `grammar` | 491 | `532ea2b9e3d711ee2ed2a6c1796e9745facd8c0410761de6d5256cca76ee808e` |
| Konomi Book 2 | `n5-past-descriptions-and-comparison` / `reading` | 4799 | `231097ea36d9f5db64a36637a442d5da43bec245998a3dc77a52939a7e923b89` |
| Konomi Book 2 | `n5-past-descriptions-and-comparison` / `reading` | 4800 | `73678ba8edc78c00f1dd84c9e70c8ba79c62d7b7838b0bde60a2f68daec72729` |

| Word-файл | Ссылки из действующей карты N5 | Справочное чтение в библиотеке |
|---|---|---|
| Konomi Book 1 | Две серии указательных, абзацы 753 и 1537. Принадлежность с の, 1405. Модель знакомства, 1417. | Разбор двух серий в полных диапазонах 753–761 и 1535–1541. |
| Irodori Starter | Именное предложение, абзац 15. Предпочтения, 984. Приглашение, 1115. Назначение автобуса, 1166. Вопрос об остановке, 1200. Два типа прилагательных, 1423. Вопрос о цене, 1558. | Законченные модели открыты вокруг указанных позиций. Зависимые от иллюстраций упражнения исключены из новой выборки. |
| Konomi Book 2 | Точное время с に, абзац 1554. | Время и длительность, абзацы 1805–1816 и 1927–1934. Сравнение и превосходная степень, 4792–4807. |
| Irodori Elementary 1 | Чтение диалога о том, сколько времени осталось, абзац 1491. | Прошедшее именное сказуемое, абзацы 490–491. Причина с で, 765. Получение предмета, 1948–1949 и 1983–1984. |

Проверенные фрагменты служат объяснением или образцом для чтения. Самостоятельный вопрос с だれの, длительность и частота, направление передачи, прошедшие формы прилагательных и сравнение проверяются в авторском банке NihongoAI. [Карта пробелов и очередь наполнения](MINNA_RECOVERY.md#очерёдность-пополнения).

Чтобы открыть готовую подборку на этом компьютере, запустите приложение с `NIHONGO_DATA_DIR`, указывающим на `.local/reference-docx-coverage`. Используйте «Библиотеку» или «Карту программы» N5. Для воспроизведения допуска в другом профиле возьмите диапазоны и якоря из реестра, проверьте SHA-256 исходных Word, выполните `review-chapters` для каждого источника и `coverage-import` для записей с привязкой. [Команды локального допуска](RELEASE.md#приём-материалов-в-карантин).

### Фрагменты Irodori для N4 и N3

Профиль `.local/reference-docx-coverage-n4-n3` содержит подборку N5 и восемь дополнительных ссылок. В «Карте программы» они открывают точный абзац с происхождением и отметкой локального допуска. Границы и SHA-256 внесены в реестр. Для индивидуального чтения допущены завершённые текстовые примеры. Использование в распространяемых материалах требует сверки условий для конкретного фрагмента. [Реестр диапазонов](knowledge/reference-docx-coverage.json) · [Грамматические тетради Word](https://www.irodori.jpf.go.jp/en/resources.html) · [Условия Irodori](https://www.irodori.jpf.go.jp/en/privacy.html).

| Уровень NihongoAI · издание Irodori | Темы, навыки и точные позиции |
|---|---|
| N4 · Elementary 2, A2 | Причина с `ので` · абзацы 257–258. Планы с `つもり` · 688–691. Запрет в двух регистрах · 1224. Вопрос о разрешении · 1387. Все четыре позиции относятся к грамматике. |
| N3 · Pre-Intermediate, A2/B1 | Условный совет с `～ば` · абзацы 590–591. Передача чужого желания · 1547–1548. Связность туристической заметки · 1587–1588, чтение. Вежливый регистр в гостинице · 1811–1812. |

Следующие позиции для внешнего чтения проверены по открытым страницам. Для N2 указаны раздел о допуске читателей Токийского главного здания Национальной парламентской библиотеки Японии и раздел 1 памятки для читателей младше 18 лет. Для N1 указаны определение начала цветения в FAQ JMA и колонка 3 в разделе 4 доклада «日本の気候変動2025». В подборке используются ссылки с указанием учреждения. Для публикации переработанного текста нужны указание происхождения, отметка изменений и проверка прав третьих лиц и исключений. [Правило допуска](https://www.ndl.go.jp/tokyo/notes) · [Памятка](https://www.ndl.go.jp/tokyo/under18) · [Условия NDL](https://www.ndl.go.jp/sitepolicy/terms) · [FAQ JMA](https://www.data.jma.go.jp/tokyo/shosai/kanyoho/sakura/sakura.html) · [Колонка 3](https://www.data.jma.go.jp/cpdinfo/ccj/2025/html_honpen/cc2025_honpen_4.html) · [Условия JMA](https://www.jma.go.jp/jma/kishou/info/coment.html).

### Внешняя практика N4 по Konomi Book 3

Позиции Portland State University Library использовались в первой версии двух заданий. После проверки доступности текущие ссылки в приложении ведут на тексты TUFS. [Текущая подборка](#источники-для-упражнений-n4n3). [Каталог заданий](knowledge/external-practice.json) · [Веб-издание и лицензия](https://pdx.pressbooks.pub/beginningjapanese3/).

- «Просьба в двух регистрах» относится к грамматике темы просьб. Ученик формулирует отрицательную просьбу для приятеля и незнакомого сотрудника, сверяясь с разбором форм в Lesson 10.1 §10-1-2. [Lesson 10.1 §10-1-2](https://pdx.pressbooks.pub/beginningjapanese3/chapter/lesson-10-%E5%BF%83%E5%BE%97-can-dos-and-cannot-do/).
- «Когда можно фотографировать» относится к чтению в теме разрешения и запрета. Ученик находит разрешение с ограничением и запрет в диалогах, затем пересказывает правила из нового авторского объявления мастерской. [Lesson 10.2 §10-2-1 · разрешение](https://pdx.pressbooks.pub/beginningjapanese3/chapter/dialogue-10-2/) · [Lesson 10.3 §10-3-1 · запрет](https://pdx.pressbooks.pub/beginningjapanese3/chapter/lesson-10-3/).

### Внешняя практика чтения и аудирования N2–N1

В первой подборке было четыре задания. Для чтения в ней используются страницы NDL и JMA, указанные выше. [Дополнительная подборка](#источники-для-упражнений-n2n1). Для аудирования N2 выбраны три записи из урока 16 Irodori Pre-Intermediate, `16-03`–`16-05`. Учебная задача требует сопоставить просьбы и ответы сотрудников из двух разговоров. Уровень записей у издателя — A2/B1. Страница проигрывателя и адреса трёх дорожек доступны. [Урок 16 и проигрыватель](https://www.irodori.jpf.go.jp/pre-intermediate/audio/lesson16.html) · [Условия Irodori](https://www.irodori.jpf.go.jp/en/privacy.html).

Для аудирования N1 выбран отдельный пятиминутный доклад 石黒圭 о корпусе речи изучающих японский. Проигрыватель открыл запись на официальном канале, воспроизведение началось. В описании NINJAL подтверждены обе группы говорящих и сравниваемые наречия. Ученик пересказывает результат по-японски и объясняет, какими данными он ограничен. Запись используется целиком по внешней ссылке. [Описание NINJAL](https://www2.ninjal.ac.jp/openhouse/2020/announcement-a.html) · [Запись доклада](https://www.youtube.com/watch?v=Vzubw1z0pD0) · [Условия NINJAL](https://www.ninjal.ac.jp/utility/policy/).

В резерве остаётся доклад 伊藤たかね о споре вокруг прошедшего времени. Официальная программа указывает время выступления на мероприятии. Отдельная запись длится около 25 минут и доступна по объявлению канала до 19 марта 2027 года. Границы короткого фрагмента внутри записи ещё предстоит сверить. [Программа NINJAL](https://www.ninjal.ac.jp/events_jp/20260320a/) · [Запись доклада](https://www.youtube.com/watch?v=XI9IFgSeKlA).

Колоды Anki используются как дополнительный источник слов для карточек. Словарь, шаблон, медиа и история учитываются по данным конкретного пакета. Для локального импорта действует путь предпросмотра, снимка и явной активации. [Инструкция по импорту](RELEASE.md#как-активировать-карточки-anki).

## Minna no Nihongo и дополнительные материалы N5–N1

Учебники, тетради, комментарии, упражнения, чтение и звук Minna no Nihongo сверены с каталогом 3A Network. Для восстановления тем 1–12 выбрано второе издание 初級 I. Официальные Word-оригиналы в открытом доступе не найдены. Реестр фиксирует доступ и условия каждой группы, а рабочая выборка связывает материалы с конкретными задачами NihongoAI. [Реестр 3A](MINNA_RECOVERY.md#реестр-3a-network) · [Дополнительные источники](MINNA_RECOVERY.md#дополнительные-источники) · [Рабочая выборка](MINNA_RECOVERY.md#рабочая-выборка-для-курса).

Для темы знакомства в карту N5 добавлены внешние ссылки на бесплатное воспроизведение CD основного учебника 3A, 初級 I, 2-е издание, и дорожек урока 3 Irodori Starter. В поставке используется авторская инструкция с критериями самопроверки. [Точные позиции и роль](MINNA_RECOVERY.md#первая-подборка-для-знакомства) · [Плеер 3A](https://www.3anet.co.jp/np/resrcs/230020/) · [Плеер Irodori](https://www.irodori.jpf.go.jp/en/starter/audio/lesson03.html).

### Дополнительные позиции для тем Minna 1, 6 и 11

| Источник и издание | Точная позиция и роль в курсе | Доступность и использование |
| --- | --- | --- |
| TUFS言語モジュール, Токийский университет иностранных языков, веб-издание 日本語会話モジュール | Модуль 04 с учебным представлением, таблица 日本語・発音. N5, тема 1, выборочное чтение японских реплик в авторском задании. | Открытый фрагмент на сайте TUFS. [Текст модуля 04](https://www.coelang.tufs.ac.jp/mt/ja/dmod/class/ja_04_p.html). |
| TUFS言語モジュール, Токийский университет иностранных языков, веб-издание 日本語会話モジュール | Модуль 36 招待する. N5, тема 6, понимание приглашения на слух и своя реплика по новой ситуации. | Открытый плеер на сайте TUFS. [Модуль 36](https://www.coelang.tufs.ac.jp/mt/ja/dmod/class/ja_36.html). |
| Irodori Starter, The Japan Foundation, англоязычное веб-издание | Урок 6, дорожки 06-15 и 06-17. N5, тема 11, считать предметы на слух и сформулировать свой заказ. | Открытый MP3-плеер на сайте издателя. [Урок 6](https://www.irodori.jpf.go.jp/en/starter/audio/lesson06.html). |

Курс открывает оригинал у поставщика и показывает авторское задание с самопроверкой в приложении. У TUFS предусмотрены прямые ссылки с указанием источника. У Irodori действуют условия сайта Japan Foundation. [Правила TUFS](https://www.coelang.tufs.ac.jp/m/info.html) · [Условия Irodori](https://www.irodori.jpf.go.jp/en/privacy.html).

### Видеодиалоги для тем Minna 7–10 и 12

| Источник и издание | Точная позиция и учебная роль | Доступность |
| --- | --- | --- |
| TUFS言語モジュール, Токийский университет иностранных языков, веб-издание 日本語会話モジュール | N5, тема 7. Модуль 06, передача сувенира и ответ получателя. | [Ролик и реплики](https://www.coelang.tufs.ac.jp/mt/ja/dmod/class/ja_06.html). |
| Marugoto Plus, Starter A1, The Japan Foundation Japanese-Language Institute, Kansai, английская версия сайта | N5, тема 8. Урок 8, Can-do 21, ролик Practice. Описание дома и знакомство с помещениями. | [Ролик с переключаемыми субтитрами](https://a1.marugotoweb.jp/en/can-do21.php). |
| TUFS言語モジュール, веб-издание 日本語会話モジュール | N5, тема 9. Модуль 19, предпочтения собеседников о фильмах. | [Ролик и реплики](https://www.coelang.tufs.ac.jp/mt/ja/dmod/class/ja_19.html). |
| TUFS言語モジュール, веб-издание 日本語会話モジュール | N5, тема 10. Модуль 16, этаж, соседнее помещение и путь до кассы. | [Ролик и реплики](https://www.coelang.tufs.ac.jp/mt/ja/dmod/class/ja_16.html). |
| TUFS言語モジュール, веб-издание 日本語会話モジュール | N5, тема 12. Модуль 24, сравнение районов и выбор места. | [Ролик и реплики](https://www.coelang.tufs.ac.jp/mt/ja/dmod/class/ja_24.html). |

Все пять позиций связываются с авторским заданием на слух и новой короткой устной ситуацией. Marugoto Plus разрешает ссылки на свои страницы и ограничивает воспроизведение материалов условиями сайта. TUFS — проект 東京外国語大学21世紀COEプログラム「言語運用を基盤とする言語情報学拠点」. Условия проекта предусматривают ссылку с атрибуцией и ограничивают рекламное и коммерческое использование. Ролики воспроизводятся у поставщиков. [Условия Marugoto Plus](https://marugotoweb.jp/en/site_policy.php) · [Условия TUFS](https://www.coelang.tufs.ac.jp/m/info.html).

### GENKI и Hirogaru в практических заданиях

| Источник и издание | Точная позиция и учебная роль | Доступность |
| --- | --- | --- |
| GENKI, The Japan Times Publishing, веб-серия Video collection of sentence patterns | N5, тема 2. Урок 2, ролик 2-4, поиск владельца телефона. | Браузерный плеер YouTube, две официальные версии. [Список издателя](https://genki3.japantimes.co.jp/site/video/en/index.html). |
| TUFS言語モジュール, Токийский университет иностранных языков, веб-издание 日本語会話モジュール | N5, тема 4. Модуль 12, время работы библиотеки в каникулы. | [Ролик и реплики](https://www.coelang.tufs.ac.jp/mt/ja/dmod/class/ja_12.html). |
| Hirogaru, The Japan Foundation Japanese-Language Institute, Kansai, японское веб-издание | N5, тема 9. Статья 野鳥を探して里山へ, первые три фрагмента об увлечении и сборах. | [Текст с фуриганой](https://www.hirogaru-nihongo.jpf.go.jp/outdoor/article/yachoo/index.html). |
| Hirogaru, японское веб-издание | N5, тема 10. Статья 図書館の展示, абзац о выставках к Сэцубуну и Дню детей. | [Текст с фуриганой](https://www.hirogaru-nihongo.jpf.go.jp/book/article/tenji/). |
| Hirogaru, японское веб-издание | N3, связки причины и результата. Статья 中古本の店で聞きました, Q1, первые два абзаца ответа. | [Интервью с фуриганой](https://www.hirogaru-nihongo.jpf.go.jp/book/article/tyukohon/). |

Записи и тексты открываются по внешним ссылкам. Условия GENKI и Hirogaru ограничивают копирование материалов. У TUFS сохраняется атрибуция университетского проекта. На этих страницах NihongoAI предлагает авторские задания на слух или чтение. [Права GENKI](https://jtpublishing.co.jp/copyright-policy/) · [Условия TUFS](https://www.coelang.tufs.ac.jp/m/info.html) · [Условия Hirogaru](https://www.hirogaru-nihongo.jpf.go.jp/en/site_policy/index.html).

Возможные диалоги Emiko Konomi, Beginning Japanese for Professionals: Book 1, проверены по каталогу Portland State University Library. Для тем 9 и 10 подходят Dialogue 3 урока 4.3 и Dialogue 4 урока 3.4. В браузере ссылки Pressbooks вернули HTTP 403. В реестре сохранён редактируемый оригинал Word от издателя, а задания этой партии ведут на доступные страницы Hirogaru. [Книга и Word](https://pdxscholar.library.pdx.edu/pdxopen/6/).

### Источники для упражнений N4–N3

| Источник и издание | Точные позиции | Учебная роль |
| --- | --- | --- |
| TUFS言語モジュール, Токийский университет иностранных языков, веб-издание 日本語会話モジュール | N4, модули 10 и 26, ролики о летних планах и причинах отсутствия. Модули 30, 32 и 34, японские текстовые диалоги о разрешении, запрете и просьбе. | Аудирование и чтение, затем собственная реплика или пересказ правил. |
| TUFS言語モジュール, то же издание | N3, модули 23, 05 и 27, от условий соревнований до просьбы о рекомендации. | Аудирование, передача слов и выбор регистра в новой ситуации. |
| Marugoto Plus, Elementary 1 A2, английская версия, The Japan Foundation Japanese-Language Institute, Kansai | N4, урок 7, Grammar Notes, раздел 1, письменные диалоги ① и ②. | Чтение диалогов о выборе места и переносе времени. [Задание](https://a2.marugotoweb.jp/en/grammar/description/007.html). |
| GENKI, The Japan Times Publishing, веб-серия Video collection of sentence patterns | N3, ролик 8-3 из урока 8, японские субтитры. | Образец передачи слов после самостоятельного пересказа другой сцены. [Ролик](https://www.youtube.com/watch?v=BV50G_YsezM) · [Список издателя](https://genki3.japantimes.co.jp/site/video/en/index.html). |

В каталоге используются внешние ссылки на страницы поставщиков и авторские критерии. Marugoto Plus разрешает ссылки. Для TUFS действуют условия атрибуции университетского проекта. Точное положение каждого ролика и текста указано в задании. [Условия TUFS](https://www.coelang.tufs.ac.jp/m/info.html) · [Условия Marugoto Plus](https://marugotoweb.jp/en/site_policy.php) · [Права GENKI](https://jtpublishing.co.jp/copyright-policy/) · [Рабочая подборка](MINNA_RECOVERY.md#внешние-задания-n4n3).

Emiko Konomi, Beginning Japanese for Professionals: Book 3, Portland State University Library. Lesson 10.1 §10-1-2, Lesson 10.2 §10-2-1 и Lesson 10.3 §10-3-1 остаются в реестре. Их страницы Pressbooks в среде учебной сборки ответили HTTP 403. В уроках использованы открывшиеся альтернативы TUFS. [Издание 2019 и Word](#редактируемые-оригиналы-word).

### Источники для упражнений N2–N1

| Источник и издание | Точная позиция и роль | Доступность |
| --- | --- | --- |
| NINJAL, ことばの波止場, веб-статья Ноды Хисаси, 2022 | N2, разделы 際立たせるかぼかすか и ことばで表すかどうか. Чтение и анализ противопоставления. | [Статья](https://kotoba.ninjal.ac.jp/digest/11/d-11-01/). |
| NINJAL, ことば研究館, Таро Итимура, веб-ответ 214, 2023 | N2, начало ответа и примеры ①–②. Сохранение оценки при смене регистра. | [Пояснение](https://kotoba.ninjal.ac.jp/qa/yokuaru/qa-214/). |
| Агентство по делам потребителей Японии и Министерство сельского хозяйства Японии, релизы об оценке за 2022 финансовый год | N2, первый абзац 詳細 и раздел 1 с таблицей. Чтение двух публикаций об одном наборе данных. | [Агентство](https://www.caa.go.jp/notice/entry/038363/index.html) · [Министерство](https://www.maff.go.jp/j/press/shokuhin/recycle/240621.html). |
| Нацумэ Сосэки, 私の個人主義, Aozora Bunko, XHTML №772, в современной орфографии на основе издания Chikuma Shobō | N1, два абзаца с первым тезисом о развитии своей индивидуальности и свободе других. Анализ аргумента и аудитории. | [Карточка издания](https://www.aozora.gr.jp/cards/000148/card772.html) · [Читать](https://www.aozora.gr.jp/cards/000148/files/772_33100.html). |
| NINJAL, ことば研究館, веб-ответ 189 | N1, раздел 敬意表現は敬語を含んでいる. Значение двух абстрактных терминов и применение к собственному примеру. | [Пояснение](https://kotoba.ninjal.ac.jp/qa/yokuaru/qa-189/). |
| Управление по делам культуры Японии, сообщение от 11.01.2022 | N1, раздел 3 建議の内容. Различие целей официальных документов и выбор языка для читателя. | [Сообщение](https://www.bunka.go.jp/koho_hodo_oshirase/hodohappyo/93651301.html). |

Оригиналы открываются на сайтах источников, а вопросы и критерии написаны для NihongoAI. Условия Управления по делам культуры предусматривают запуск в новой вкладке с указанием источника. Для CAA, MAFF и Aozora действуют условия соответствующих сайтов, у NINJAL действует политика института. [Условия 文化庁](https://www.bunka.go.jp/bunkacho_homepage/) · [Условия CAA](https://www.caa.go.jp/terms_of_use/) · [Условия MAFF](https://www.maff.go.jp/j/use/link.html) · [Условия Aozora Bunko](https://www.aozora.gr.jp/guide/kijyunn.html) · [Политика NINJAL](https://www.ninjal.ac.jp/utility/policy/).

**QUARTET, The Japan Times Publishing.** В первом томе N3 урок 2 «先生への手紙» подходит для сравнения регистра письма и устного сообщения. Во втором томе N2 урок 8 «『日本一の旅館』加賀屋の女将に聞く» подходит для работы с интервью, а «温泉旅行» из того же урока даёт отдельную аудиопрактику. В реестре зафиксированы учебники, тетради и позиции у издателя. Полные тексты доступны по приобретённому изданию, записи издатель выдаёт через свой сервис и приложение OTO Navi. Редактируемый Word для этих позиций не подтверждён. Использование в NihongoAI на этом этапе — рекомендация авторизованного издания с точной главой. [Тома и тетради](https://quartet.japantimes.co.jp/en/about/) · [Позиции по урокам](https://quartet.japantimes.co.jp/learner/) · [Аудио](https://quartet.japantimes.co.jp/en/faq/) · [Условия издателя](https://jtpublishing.co.jp/copyright-policy/).

### Записи для аудирования и пересказа N2–N1

| Автор или организация | Уровень и точная позиция | Доступ |
| --- | --- | --- |
| Okkei Japanese, ведущие Okkei и Shun, выпуск 72 о детстве и доме | N2, 07:14–11:20 главы 家にいる事好き？. Сопоставление двух спонтанных реплик и причин. | Бесплатная запись на канале ведущих и открытая веб-расшифровка автора. [Видео](https://www.youtube.com/watch?v=MmvaYPjogwQ&t=434s) · [Расшифровка](https://www.okkeijapanese.com/childhood-home-listening-okkei-japanese-72/). |
| Саори Синода (篠田沙織), TEDxWasedaU, выступление о пищевых потерях | N2, полная запись 10 мин 45 с и раздел 詳細 более позднего сообщения CAA с оценкой за 2022 финансовый год. | Открытый ролик на официальном канале TEDx Talks и сообщение агентства. [Видео](https://www.youtube.com/watch?v=2ialVwDvQsQ) · [Карточка выступления](https://www.ted.com/talks/jan_2020_bc116f29-ac05-43c7-be30-edb278c32e68) · [Сообщение CAA](https://www.caa.go.jp/notice/entry/038363/index.html). |
| Токийский университет, серия UTokyo Online Education, часть 2 | N1, 8 мин 14 с. Лекции UTokyo OCW и публичные материалы 東大TV, общие и разные задачи двух проектов. | Открытый выпуск на канале университета. [Видео](https://www.youtube.com/watch?v=zl0fnQfgbrc) · [Каталог университета](https://ch.u-tokyo.ac.jp/content/?id=by0VZyx043jJ). |
| Токийский университет, серия UTokyo Online Education, часть 3 | N1, 5 мин 17 с. Права и редактирование перед публикацией. Используется вместе с частью 2 для устного ответа. | Открытый выпуск на канале университета. [Видео](https://www.youtube.com/watch?v=64GfxInoPSw) · [Каталог университета](https://ch.u-tokyo.ac.jp/content/?id=EG6r7kMK6lEw). |

Приложение открывает страницы производителей и официальные ролики в новой вкладке с указанием авторства. В сборку входят авторские вопросы и критерии самопроверки. Для записи Okkei Japanese используется открытая веб-расшифровка на сайте ведущего. Использование копий видео, аудио и расшифровок в курсе требует отдельной проверки условий. [Политика TED](https://www.ted.com/about/our-organization/our-policies-terms/ted-talks-usage-policy) · [Условия ссылок Токийского университета](https://ch.u-tokyo.ac.jp/link-policy/).

### Источники для остальных тем N5

| Источник | Издание и точные позиции | Использование |
| --- | --- | --- |
| **GENKI I**, The Japan Times Publishing, третье издание | Урок 1, диалог «Новые друзья». Урок 3, ролики 3-3 о направлении и 3-4 о привычном действии. Урок 4, ролик 4-5 о прошедшем. | Открытые официальные записи для устной практики и письма на новых ситуациях. [Диалоги](https://genki3.japantimes.co.jp/en/student/dialoguevideo.html) · [Ролики по моделям](https://genki3.japantimes.co.jp/site/video/en/index.html) · [Учебник](https://store.jtpublishing.co.jp/en/products/1730) · [Условия](https://jtpublishing.co.jp/copyright-policy/). |
| **Erin’s Challenge! I Can Speak Japanese.**, The Japan Foundation, институт Урава, веб-библиотека | Урок 8, основная сценка в магазине пончиков. | Открытая запись у издателя как образец для отдельного заказа. Библиотека разрешает ссылки. [Сценка](https://www.erin.jpf.go.jp/jp/lesson/08/basic/) · [Условия](https://www.erin.jpf.go.jp/en/policy/). |
| **Marugoto Plus Starter A1**, The Japan Foundation, институт Кансай, веб-издание | Две таблицы каны, клетки shi, tsu и mi. | Две открытые интерактивные страницы с произношением и начертаниями. Ученик использует их, чтобы проверить набор японским вводом. [Хирагана](https://a1.marugotoweb.jp/ja/hiragana.php) · [Катакана](https://a1.marugotoweb.jp/ja/katakana.php) · [Об издании](https://a1.marugotoweb.jp/en/about_this_site.php). |
| **TUFS Language Modules**, Токийский университет иностранных языков, веб-модули японского | Диалог 12 о времени работы библиотеки, диалог 08 о заказе в магазине, грамматика урока 2, шаг 2, примеры 1–8. | Открытые страницы для чтения, устной договорённости и грамматики. Университет разрешает ссылки с атрибуцией и оговаривает использование вне рекламы и коммерции. [Диалог 12](https://www.coelang.tufs.ac.jp/mt/ja/dmod/class/ja_12.html) · [Диалог 08](https://www.coelang.tufs.ac.jp/mt/ja/dmod/class/ja_08.html) · [Грамматика](https://www.coelang.tufs.ac.jp/mt/ja/gmod/courses/c01/lesson02/step2/explanation/006.html) · [Условия ссылок](https://www.coelang.tufs.ac.jp/m/info.html). |
| **しののめ茶寮**, официальный сайт кафе | Веб-меню, раздел холодных напитков и обычный режим работы. | Открытая страница для чтения названий, цен и часов. Цена и расписание берутся с текущей страницы, а праздничные исключения публикуются отдельно. [Меню](https://shinonome.jiyu.jp/%E3%83%A1%E3%83%8B%E3%83%A5%E3%83%BC). |

В сборку входят ссылки с атрибуцией, авторские ситуации и критерии самопроверки. Для локального подключения источников сохраняется приоритет проверенных редактируемых оригиналов Word.

### Источники для второго контекста N4–N1

| Автор или организация | Издание и точная позиция | Учебное применение |
| --- | --- | --- |
| The Japan Foundation, институт Урава | Erin’s Challenge, веб-издание, урок 2, основная сценка школьной экскурсии. | N4, открытая запись и самостоятельная устная просьба. [Сценка](https://www.erin.jpf.go.jp/jp/lesson/02/basic/) · [Условия](https://www.erin.jpf.go.jp/en/policy/). |
| Токийский национальный музей | Веб-правила для посетителей, раздел 撮影（写真・動画）. | N4, чтение реального правила, ограничения и условное разрешение. [Страница музея](https://www.tnm.jp/modules/r_free_page/index.php?id=127&lang=ja). |
| Правительство Токио | 広報東京都, декабрь 2024, раздел о やさしい日本語, пара о ветре и поезде. | N4, причина с ので и короткое авторское сообщение о задержке. [Публикация](https://www.koho.metro.tokyo.lg.jp/2024/12/01.html). |
| Министерство окружающей среды Японии | ecojin, 9.08.2023, абзац о 気化熱 и первый совет. | N3, причинно-следственная цепочка и письменное объяснение. [Публикация](https://www.env.go.jp/guide/info/ecojin/action/20230809.html). |
| Городские библиотеки Осаки | Справка «Посещение библиотеки», раздел 返すときは, правила продления. | N3, чтение условия, результата и исключения. [Справка](https://www.oml.city.osaka.lg.jp/page/483.html). |
| Токийский университет, автор колонки おおさわ | Публикация от 27.03.2026 о лекции Ясуси Асами, два раздела о выборе специальности и исследованиях жилья. | N3, устный пересказ по открытому тексту. [Колонка](https://ch.u-tokyo.ac.jp/columns/pipili26_2024_final-lecture_asami/) · [Условия ссылок](https://ch.u-tokyo.ac.jp/link-policy/). |
| Министерство образования Японии | Tsunahiro, уровень 3, 職場であいさつをしよう, сцены 1-2 и 1-3. | N3, две самостоятельные реплики по ситуации. [Урок](https://tsunagarujp.mext.go.jp/level03/c05?lang_id=JA) · [Условия использования](https://tsunagarujp.mext.go.jp/faq). |
| Министерство образования Японии, выступающий 吉水理事 | Протокол заседания 145 от 06.12.2024, абзац об оценках курсов. | N2, сохранение силы оценки при смене регистра. [Протокол](https://www.mext.go.jp/b_menu/shingi/chukyo/chukyo3/002/gijiroku/mext_00003.html). |
| Киотский университет, Ёсинори Хирои (広井良典) | Интервью, раздел об устойчивом обществе, абзац об экономике, среде и благосостоянии. | N1, письменное восстановление аргумента и вывод о подтексте. [Публикация](https://ifohs.kyoto-u.ac.jp/archives/1884). |

Все девять материалов доступны по внешней ссылке. В сборку включены авторские задания и самопроверка. Для локального использования сохраняется приоритет Word и проверка прав по каждому изданию. [Условия Токийского национального музея](https://www.tnm.jp/modules/r_free_page/index.php?id=195&lang=ja) · [Условия «広報東京都»](https://www.koho.metro.tokyo.lg.jp/chosakuken/index.html) · [Условия городских библиотек Осаки](https://www.oml.city.osaka.lg.jp/page/450.html) · [Условия ссылок Министерства образования](https://www.mext.go.jp/b_menu/about_link.htm).

## Словарь стартовых уроков

Статьи написаны для авторского курса NihongoAI и ссылаются на видимые японские реплики, правила или текст задания. Чтение и формы `会う` сверены с OJAD Токийского университета. Употребление вежливых форм и формул обслуживания сверено по веб-примерам Japan Foundation. [OJAD](https://www.gavo.t.u-tokyo.ac.jp/ojad/search/index/display:print/textbook:8/section:4/order:name) · [Заказ в кафе](https://www.kyozai.jpf.go.jp/kyozai/material/KTS00140/ja/render.do) · [Примеры вежливых форм](https://www.kyozai.jpf.go.jp/kyozai/material/BMA00088/ja/render.do) · [Подтверждение просьбы](https://www.kyozai.jpf.go.jp/kyozai/material/BMA00018/ja/render.do).

Восемь статей для тренировочных разговоров используют авторские реплики `sensei-conversation-v1` и `sensei-meeting-v1`. В каждой указаны выпуск и позиция реплики. Для `召し上がる`, `持ち帰り`, `待ち合わせ` и `東口` использованы словарные ориентиры. [NINJAL · 召し上がる](https://mmsrv.ninjal.ac.jp/kamus/data/item2111.html) · [Kotobank · 持ち帰り](https://kotobank.jp/word/%E6%8C%81%E5%B8%B0-2087809) · [Kotobank · 待ち合わせる](https://kotobank.jp/word/%E5%BE%85%E5%90%88%E3%81%9B%E3%82%8B-634567) · [NDL · 東口](https://ndlsearch.ndl.go.jp/books/R100000076-I2002037ea9613Zvvo09E).

Спряжение для `会う`, `お願いする`, `召し上がる`, `持ち帰る` и `付ける` строится по проверенным основам. Написание и чтение форм, а также объяснения подготовлены для NihongoAI. Японский пример слова привязан к своей позиции в курсе или тренировочном разговоре. Разбор формы ведёт к справочнику Токийского университета иностранных языков. [Вежливые непрошедшие формы](https://www.coelang.tufs.ac.jp/mt/ja/gmod/contents/explanation/023.html) · [Вежливые прошедшие формы](https://www.coelang.tufs.ac.jp/mt/ja/gmod/contents/explanation/025.html) · [Простые формы](https://www.coelang.tufs.ac.jp/mt/ja/gmod/contents/explanation/038.html).

## Начальные упражнения по кане

Пять гласных каждой азбуки сверены с таблицей хираганы и катаканы Japan Foundation. Тренировочные сочетания и объяснения написаны для NihongoAI. Версия `foundations-v1` и позиции восьми заданий закреплены в реестре `knowledge/sources.json`. [Таблица Japan Foundation](https://www.erin.jpf.go.jp/en/extra/syllabary/).

## Авторские задания для оценки навыков

Условия, примеры, варианты и объяснения в `knowledge/recovery.json` написаны для NihongoAI. Реестр фиксирует допуск, контрольную сумму и точную позицию каждой пробы. Задания связаны с темами карты программы и покрывают отдельные текстовые навыки в диапазоне N5–N1. [Банк заданий](knowledge/recovery.json) · [Реестр](knowledge/sources.json).

В авторских блоках восстановления используются отдельные примеры и новые задания по тем же парам темы и навыка. Реестр фиксирует версию и позицию каждого блока. [Блоки N5–N3](knowledge/recovery-practice-basics.json) · [Блоки N2–N1](knowledge/recovery-practice-advanced.json).

Второй выпуск диагностики включает исходный банк и три авторских дополнения. Новые условия и учебные блоки допущены по собственным контрольным суммам. [Стартовые темы N5](knowledge/recovery-expansion-n5-core.json) · [Темы N5–N4](knowledge/recovery-expansion-n5-n4.json) · [Темы N3–N1](knowledge/recovery-expansion-n3-n1.json).

Пятый выпуск добавляет 44 оригинальные текстовые пробы для пар «тема и навык» с одним прежним заданием. Каждая проба привязана к своей позиции в авторском каталоге и проверяется по контрольной сумме. [N5–N4](knowledge/recovery-depth-n5-n4.json) · [N3](knowledge/recovery-depth-n3.json) · [N2–N1](knowledge/recovery-depth-n2-n1.json).

Шестой выпуск добавляет 72 авторские текстовые пробы N5. В реестре закреплены точные позиции и контрольные суммы трёх новых каталогов. [Знакомство и кафе](knowledge/recovery-recheck-n5-intro-cafe.json) · [Встреча, кана и повседневность](knowledge/recovery-recheck-n5-meeting-kana-daily.json) · [Движение, расписания и реплики](knowledge/recovery-recheck-n5-movement-menus-dialogue.json).

Седьмой выпуск добавляет 32 авторские текстовые пробы N4. Каждую пробу реестр связывает с точной позицией в каталоге и контрольной суммой. [て-форма и просьбы](knowledge/recovery-recheck-n4-requests.json) · [Разрешение и запрет](knowledge/recovery-recheck-n4-permission.json) · [Планы и причины](knowledge/recovery-recheck-n4-plans-reasons.json).

Восьмой выпуск добавляет 30 авторских текстовых проб N3. Их формулировки и ключи закреплены в реестре по точной позиции и контрольной сумме. [Причина и результат](knowledge/recovery-recheck-n3-cause.json) · [Условия и передача слов](knowledge/recovery-recheck-n3-condition-speech.json) · [Учёба и работа](knowledge/recovery-recheck-n3-registers.json).

Девятый выпуск добавляет 30 авторских текстовых проб N2. Для каждого задания в реестре указаны точная позиция и контрольная сумма. [Условия и исключения](knowledge/recovery-recheck-n2-conditions.json) · [Уступка и сопоставление материалов](knowledge/recovery-recheck-n2-contrasts-materials.json) · [Формальный регистр](knowledge/recovery-recheck-n2-register.json).

Десятый выпуск добавляет 26 авторских текстовых проб N1. В реестре указаны позиция и контрольная сумма каждого задания. [Аргументация и подтекст](knowledge/recovery-recheck-n1-argument.json) · [Лексика и формальный стиль](knowledge/recovery-recheck-n1-style.json) · [Дискуссии и синтез источников](knowledge/recovery-recheck-n1-synthesis.json).

Одиннадцатый выпуск добавляет 12 авторских проб и три учебных блока N5 по указательным словам и принадлежности. Различие двух серий, выбор по положению собеседников и вопрос о владельце сверены с Japan Foundation. Условия, диалоги и ключи написаны для NihongoAI. [Грамматика](knowledge/recovery-n5-reference-grammar.json) · [Чтение](knowledge/recovery-n5-reference-reading.json) · [Письмо](knowledge/recovery-n5-reference-writing.json) · [Учебная справка Japan Foundation](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00024/ja/render.do) · [Marugoto Plus](https://a1.marugotoweb.jp/ja/appendix_03.php).

Для отложенной проверки темы подготовлена отдельная авторская ситуация «Шарф в читальном зале». Позиция, версия и контрольная сумма закреплены в реестре. Ученик формулирует вопрос самостоятельно. [Банк отложенной проверки](knowledge/recovery-transfer.json) · [Реестр](knowledge/sources.json).

Двенадцатый выпуск добавляет 12 авторских проб и три учебных блока N5 по местам, происхождению и цене. Указательные места, вежливое どちら и вопрос о цене сверены по материалам Japan Foundation. Вопрос с どこの разбирается в контексте производства вещи. Ситуации и ответы написаны для NihongoAI. Для самостоятельной проверки через три дня подготовлена отдельная ситуация «Кружка на ярмарке» со своей версией. [Грамматика](knowledge/recovery-n5-place-grammar.json) · [Чтение](knowledge/recovery-n5-place-reading.json) · [Письмо](knowledge/recovery-n5-place-writing.json) · [Отложенная проверка](knowledge/recovery-transfer-place.json) · [Указательные места](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00023/ja/render.do) · [Вежливые указательные](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00015/ja/render.do) · [Marugoto Plus](https://a1.marugotoweb.jp/en/appendix_02.php).

Тринадцатый выпуск добавляет 12 авторских проб и три учебных блока N5 по средству действия, передаче предметов и завершённым делам. Цели темы сверены по оглавлению второго издания Minna no Nihongo. Средство с で, направление передачи с あげる／もらう и ответы о завершённости с もう／まだ сверены по Japan Foundation. Учебные тексты, ответы и отложенная проверка «Альбом к семейному празднику» написаны для NihongoAI. [Грамматика](knowledge/recovery-n5-means-grammar.json) · [Чтение](knowledge/recovery-n5-means-reading.json) · [Письмо](knowledge/recovery-n5-means-writing.json) · [Отложенная проверка](knowledge/recovery-transfer-means.json) · [Оглавление издателя](https://www.3anet.co.jp/np/books/2300/) · [Средство с で](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00044/ja/render.do) · [Передача предметов](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00004/ja/render.do) · [Завершённость с もう／まだ](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00146/ja/render.do).

Четырнадцатый выпуск добавляет 36 проб и девять учебных блоков по темам 8, 11 и 12 второго издания Minna no Nihongo. Все объяснения, учебные диалоги, задания и варианты ответов созданы для NihongoAI. [Оглавление издателя](https://www.3anet.co.jp/np/books/2300/) · [Реестр](knowledge/sources.json).

- **Описание предметов и мест.** Употребление い- и な-прилагательных сверено по Japan Foundation. В самостоятельной проверке ученик описывает комнату для репетиции. [Грамматика](knowledge/recovery-n5-adjective-grammar.json) · [Чтение](knowledge/recovery-n5-adjective-reading.json) · [Письмо](knowledge/recovery-n5-adjective-writing.json) · [Отложенная проверка](knowledge/recovery-transfer-adjective.json) · [Справка о прилагательных](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00159/ja/render.do).
- **Количество, длительность и частота.** Счётные слова и обозначение частоты с に сверены по Japan Foundation. Новая проверка использует ситуацию проката. [Грамматика](knowledge/recovery-n5-quantity-grammar.json) · [Чтение](knowledge/recovery-n5-quantity-reading.json) · [Письмо](knowledge/recovery-n5-quantity-writing.json) · [Отложенная проверка](knowledge/recovery-transfer-quantity.json) · [Счётные слова](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00021/ja/render.do) · [Частота и период](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00043/ja/render.do).
- **Прошедшие описания и сравнение.** Прошедшие формы прилагательных, より／のほうが и いちばん сверены по Japan Foundation. Новая проверка предлагает сравнить два зала по впечатлению от визита. [Грамматика](knowledge/recovery-n5-comparison-grammar.json) · [Чтение](knowledge/recovery-n5-comparison-reading.json) · [Письмо](knowledge/recovery-n5-comparison-writing.json) · [Отложенная проверка](knowledge/recovery-transfer-comparison.json) · [Прошедшие формы](https://www.kyozai.jpf.go.jp/kyozai/material/KML00002/ja/render.do) · [Сравнение](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00104/ja/render.do).

Пятнадцатый выпуск добавляет 72 пробы и 18 учебных блоков по темам 1, 4–6, 9 и 10 второго издания Minna no Nihongo. Все объяснения, учебные диалоги, задания и варианты ответов созданы для NihongoAI. В реестре записаны выпуск, контрольная сумма и точная позиция каждого задания. [Оглавление издателя](https://www.3anet.co.jp/np/books/2300/) · [Реестр](knowledge/sources.json).

- **Знакомство и именные формы.** Вежливое утверждение и отрицание сверены по Japan Foundation. В самостоятельной проверке ученик уточняет свою роль на ярмарке. [Справка об именных формах](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00164/ja/render.do) · [Отложенная проверка](knowledge/recovery-transfer-identity.json).
- **Часы работы и вежливые глагольные формы.** Границы времени сверены по Japan Foundation. Новое задание предлагает рассказать о вчерашней смене и сегодняшнем выходном. [Справка о から／まで](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00049/ja/render.do) · [Отложенная проверка](knowledge/recovery-transfer-routine.json).
- **Поездка, транспорт и спутник.** Употребление と и транспортного で сверено по Japan Foundation. Новое задание проверяет самостоятельный рассказ о поездке со спутником. [Спутник с と](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00047/ja/render.do) · [Средство с で](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00044/ja/render.do) · [Отложенная проверка](knowledge/recovery-transfer-journey.json).
- **Приглашение и место действия.** Вопрос-приглашение с ませんか сверён по Japan Foundation. В новой ситуации ученик приглашает друга посмотреть фильм. [Справка о ませんか](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00150/ja/render.do) · [Отложенная проверка](knowledge/recovery-transfer-invitation.json).
- **Предпочтения, понимание и причина.** 好き с が и причинное から сверены по Japan Foundation. Проверка предлагает рассказать о том, почему ученик слушает песни на японском. [Предпочтения](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00163/ja/render.do) · [Причина](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00036/ja/render.do) · [Отложенная проверка](knowledge/recovery-transfer-preference.json).
- **Наличие и расположение.** Различие あります／います и порядок слов для нового и известного предмета сведены по объяснениям Japan Foundation. Новое задание проверяет описание двора приюта. [Сообщение о наличии](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00160/ja/render.do) · [Указание расположения](https://www.kyozai.jpf.go.jp/kyozai/material/BTS00161/ja/render.do) · [Отложенная проверка](knowledge/recovery-transfer-location.json).

Шестнадцатый выпуск добавляет 24 самостоятельные пробы аудирования, 12 отдельных тренировочных записей, 24 устные пробы и 12 тренировок говорения по темам 1–12 Minna. Японские реплики, объяснения и варианты созданы для NihongoAI. Записи синтезированы локально через VOICEVOX Nemo Engine 0.26.0, стили 10005 и 10001, и включены с кредитом VOICEVOX Nemo для прослушивания. Устные ответы оцениваются по содержанию подтверждённой расшифровки. [Аудирование 1–6](knowledge/recovery-minna-listening-foundations.json) · [Аудирование 7–12](knowledge/recovery-minna-listening-everyday.json) · [Говорение](knowledge/recovery-minna-speaking.json) · [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/) · [Выпуск синтезатора](https://github.com/VOICEVOX/voicevox_nemo_engine/releases/tag/0.26.0).

Семнадцатый выпуск добавляет 32 пробы аудирования и 32 устные пробы по 16 темам N5. Новые ситуации, расшифровки, варианты и объяснения написаны для NihongoAI. Для прослушивания локально синтезированы 32 записи VOICEVOX Nemo 0.26.0. В диалогах чередуются стили 10005 и 10001. При воспроизведении виден кредит VOICEVOX Nemo. [Знакомство и первые ситуации](knowledge/recovery-n5-voice-recheck-listening-foundations.json) · [Повседневные ситуации](knowledge/recovery-n5-voice-recheck-listening-everyday.json) · [Говорение](knowledge/recovery-n5-voice-recheck-speaking.json) · [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/).

Восемнадцатый выпуск добавляет 22 пробы аудирования и 20 устных проб N4–N1. В заданиях N2 и N1 ученик сравнивает позиции, отделяет исключение от общего правила и формулирует вывод с оговоркой. Все ситуации и объяснения написаны для NihongoAI. Записи синтезированы локально через VOICEVOX Nemo 0.26.0, стили 10005 и 10001. При воспроизведении виден кредит VOICEVOX Nemo. [Аудирование N4–N3](knowledge/recovery-voice-recheck-listening-n4-n3.json) · [Аудирование N2–N1](knowledge/recovery-voice-recheck-listening-n2-n1.json) · [Говорение N4–N1](knowledge/recovery-voice-recheck-speaking-n4-n1.json) · [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/).

Связи между навыками опираются на предпосылки карты и существующие проверенные блоки восстановления. Каталог содержит авторские объяснения к 51 связи. При загрузке сверяются исходный навык, прямая предпосылка и целевой блок. [Связи в диагностике](knowledge/recovery-prerequisites.json).

## Исходная проверка материалов

Дата проверки: 10 декабря 2026 года. Проверка не заменяет разрешение правообладателя. «Принять» ниже означает принять для указанного исследования, а не для публикации. Подключённых в уроки источников в рамках этой проверки нет; подключение другими работами не проверено.

## Локальная сверка

Все 54 позиции `MATERIALS_INVENTORY.tsv` проверены по исходному относительному пути в корне рабочего пространства и в `OLDV1/`: совпадений файлов нет. Проверка ограничена этими двумя корнями; на других дисках и в других аккаунтах поиск не выполнялся. Размеры ниже — ожидаемые по архивной описи, не фактические. Наличие файлов с другими именами не установлено. Личные колоды, базы, резервные копии и учебники не переносились. В `OLDV1/data` есть другие SQLite-файлы, их происхождение и содержимое для этого отчёта не проверены. В `NihongoAI_Transfer.zip` имеется `legacy/course/course.json` (4091 байт): локальный справочный исходник; происхождение и права на распространение не подтверждены, к публикации не допущен.

- `data/apkg-preview.json` — 12239 байт; не найден.
- `data/audio-mp3.json` — 962 байт; не найден.
- `data/audio-wav.json` — 761 байт; не найден.
- `data/batch-apply.json` — 41539 байт; не найден.
- `data/batch-dry-run.json` — 41467 байт; не найден.
- `data/catalog.json` — 51816 байт; не найден.
- `data/content.sqlite` — 33054720 байт; не найден.
- `data/content.sqlite.before-batch-20261208T200706550991.bak` — 4849664 байт; не найден.
- `data/content.sqlite.before-batch-20261208T200714175773.bak` — 32980992 байт; не найден.
- `data/content.sqlite.before-batch-20261208T200847451163.bak` — 32980992 байт; не найден.
- `data/content.sqlite.before-batch-20261208T200848564309.bak` — 33054720 байт; не найден.
- `data/import-runs.jsonl` — 6254 байт; не найден.
- `data/manifest.json` — 16624 байт; не найден.
- `МАТЕРИАЛ/Hanabira/Hanabira_content.zip` — 5350190 байт; не найден.
- `МАТЕРИАЛ/Irodori/audio/GWS_X.zip` — 54971411 байт; не найден.
- `МАТЕРИАЛ/Irodori/audio/GWS_Y.zip` — 61092262 байт; не найден.
- `МАТЕРИАЛ/Irodori/audio/GWS_Z.zip` — 76350842 байт; не найден.
- `МАТЕРИАЛ/Irodori/audio/wordlist_X.zip` — 25140787 байт; не найден.
- `МАТЕРИАЛ/Irodori/audio/wordlist_Y.zip` — 22610955 байт; не найден.
- `МАТЕРИАЛ/Irodori/audio/wordlist_Z.zip` — 35674233 байт; не найден.
- `МАТЕРИАЛ/Irodori/Grammar_Worksheets_Answer.docx` — 3070926 байт; не найден.
- `МАТЕРИАЛ/Irodori/Grammar_Worksheets_X.docx` — 5483770 байт; не найден.
- `МАТЕРИАЛ/Irodori/Grammar_Worksheets_Y.docx` — 8272857 байт; не найден.
- `МАТЕРИАЛ/Irodori/Grammar_Worksheets_Z.docx` — 6373164 байт; не найден.
- `МАТЕРИАЛ/Irodori/kanji_list.xlsx` — 126048 байт; не найден.
- `МАТЕРИАЛ/Irodori/sentence_patterns_list.xlsx` — 80651 байт; не найден.
- `МАТЕРИАЛ/Irodori/wordlist_all.xlsx` — 616520 байт; не найден.
- `МАТЕРИАЛ/Konomi/audio/Lesson_00.zip` — 65746127 байт; не найден.
- `МАТЕРИАЛ/Konomi/audio/Lesson_01.zip` — 82062464 байт; не найден.
- `МАТЕРИАЛ/Konomi/audio/Lesson_02.zip` — 103695506 байт; не найден.
- `МАТЕРИАЛ/Konomi/audio/Lesson_03.zip` — 92024649 байт; не найден.
- `МАТЕРИАЛ/Konomi/audio/Lesson_04.zip` — 113651610 байт; не найден.
- `МАТЕРИАЛ/Konomi/audio/Lesson_05.zip` — 148300290 байт; не найден.
- `МАТЕРИАЛ/Konomi/audio/Lesson_06.zip` — 99109652 байт; не найден.
- `МАТЕРИАЛ/Konomi/audio/Lesson_07.zip` — 109698356 байт; не найден.
- `МАТЕРИАЛ/Konomi/audio/Lesson_08.zip` — 84920464 байт; не найден.
- `МАТЕРИАЛ/Konomi/audio/Lesson_09.zip` — 182634218 байт; не найден.
- `МАТЕРИАЛ/Konomi/audio/Lesson_10.zip` — 106237868 байт; не найден.
- `МАТЕРИАЛ/Konomi/Book_1.docx` — 682395 байт; не найден.
- `МАТЕРИАЛ/Konomi/Book_2.docx` — 641207 байт; не найден.
- `МАТЕРИАЛ/Konomi/Book_3.docx` — 518786 байт; не найден.
- `МАТЕРИАЛ/TaeKim/TaeKim_RU.zip` — 947372 байт; не найден.
- `МАТЕРИАЛ/Все колоды.apkg` — 2206804 байт; не найден.
- `МАТЕРИАЛ.zip` — 1497966087 байт; не найден.
- `日本語 OLD/Basic_Workbook_I_2012.pdf` — 3520390 байт; не найден.
- `日本語 OLD/data/nihongo.sqlite` — 10346496 байт; не найден.
- `日本語 OLD/GENKI_Kanji_Look_and_Learn.pdf` — 135277161 байт; не найден.
- `日本語 OLD/Genki_workbook_kanji.pdf` — 91324746 байт; не найден.
- `日本語 OLD/Listening Comprehension I [2003].pdf` — 4008124 байт; не найден.
- `日本語 OLD/Main_Textbook_I_Part_1_2012.pdf` — 4924002 байт; не найден.
- `日本語 OLD/Main_Textbook_I_Part_2_2012.pdf` — 32256297 байт; не найден.
- `日本語 OLD/Reading Comprehension I [2000].pdf` — 16711615 байт; не найден.
- `日本語 OLD/Translation_amp_Grammar_Notes_I_Rus__2014.pdf` — 13135831 байт; не найден.
- `日本語 OLD/Все колоды.apkg` — 2206804 байт; не найден.

## Скачанные оригиналы: Japan Foundation, Irodori

Общие сведения: издатель и правообладатели — The Japan Foundation Japanese-Language Institute, Urawa и авторы/другие правообладатели; имена авторов и исполнителей перечислены [издателем](https://www.irodori.jpf.go.jp/en/about.html). Файлы получены 10.12.2026 с официального сайта; дата конкретной версии файлов не установлена. Формат лицензии — собственные [условия использования](https://www.irodori.jpf.go.jp/en/privacy.html), не лицензия Creative Commons. Сайт прямо разрешает хранение на индивидуальном устройстве и личное обучение; для произведённых на основе сайта учебных материалов при публичном размещении требуется бесплатное предоставление и указание источника, при этом запрещены новые материалы, никак не связанные с Irodori. Коммерческое использование сайта запрещено. Условия не дают общего разрешения перепубликовать оригиналы в продукте: перед выпуском установить применимость условий и при необходимости получить разрешение. Иллюстрации нельзя изменять; использование ограничено преподаванием Irodori ([FAQ](https://www.irodori.jpf.go.jp/en/faq.html)). Атрибуция при разрешённом использовании: «© The Japan Foundation Japanese-Language Institute, Urawa, Irodori: Japanese for Life in Japan», название файла и ссылка на источник; проверить дополнительные требования правообладателей.

Уровень Starter — A1 по шкале JF; это полезный ориентир для начала N5, но не официальный перечень JLPT N5. Доступность файлов и базовая структура проверены; полная языковая проверка каждого примера и прослушивание каждого трека не проводились.

### IR-01 — Grammar Worksheets Starter

- Тип: PDF, 53 страницы; [оригинал](https://www.irodori.jpf.go.jp/assets/data/resources/Grammar_Worksheets_X.pdf); [страница ресурсов](https://www.irodori.jpf.go.jp/en/resources.html).
- Цель: проверка начальной грамматики и типов упражнений. Просмотрен урок 3: формы N です, N は N です, вопросы и отрицание; упражнения в контексте знакомства. Японские и английские инструкции, фуригана; пояснения не на русском. Рецензия на естественность всех единиц не проведена.
- Решение: принять как справочник; для урока — доработать и самостоятельно проверить каждый пример и права. Аудио и таймкоды в PDF не оценены; возможное дублирование с основным курсом намеренное.
- Путь: `materials/originals/irodori/Grammar_Worksheets_X.pdf`; SHA-256: `5a848a77f431916a661d7242a4d511f932f5b7929a8bffdc5564fafc8ae3f40a`.

### IR-02 — How to Use Grammar Worksheets / Answer

- Тип: PDF, 41 страница; [оригинал](https://www.irodori.jpf.go.jp/assets/data/resources/Grammar_Worksheets_Answer.pdf). Цель: методика и ключи к IR-01; совпадение ключей с конкретным заданием необходимо проверять по уроку и номеру.
- Решение: принять как справочник; адаптацию и публикацию проверять отдельно. Качество русских объяснений и наличие таймкодов неприменимы; японский всех ответов не проверен.
- Путь: `materials/originals/irodori/Grammar_Worksheets_Answer.pdf`; SHA-256: `4c4402c4262bb7c7ddae9f747fdec7e58b38d7f167ba992458748127a0728ace`.

### IR-03 — Japanese in the classroom

- Тип: PDF, 2 страницы; [оригинал](https://www.irodori.jpf.go.jp/assets/data/starter/pdf/X_kyoshitsu.pdf), [страница Starter](https://www.irodori.jpf.go.jp/en/starter/pdf.html). Цель: понимать базовые фразы на занятиях. Решение: доработать для русскоязычного учащегося; оценка полной читаемости и языковой точности не завершена. Отдельных таймкодов не проверено.
- Путь: `materials/originals/irodori/X_kyoshitsu.pdf`; SHA-256: `6c20d676dd8e9d57525d1193095a5d16353f6936b6cde74eb56f46c762131a7c`.

### IR-04 — Japanese in the classroom, аудио

- Тип: ZIP с 5 MP3; [оригинал](https://www.irodori.jpf.go.jp/assets/data/starter/audio/00/X_audio_L00.zip). Цель: аудирование к IR-03; архив проверен на целостность ZIP. Текстовая опора — IR-03; привязка всех фрагментов, качество звука и таймкоды не проверены прослушиванием.
- Решение: доработать — проверить дорожки и условия распространения прежде, чем включать в продукт; это дополнение к IR-03, а не независимый курс.
- Путь: `materials/originals/irodori/X_audio_L00.zip`; SHA-256: `78af30bc3ae7cc4c2538015eaf8f69f978e6ce8a26c2ed43d11f3220654e77e7`.

## Найденные материалы по ссылкам

### VID-01 — Nihongo Starter Lesson 1 Opening

- Тип: видео, [официальная публикация CHiLO Book](https://www.youtube.com/watch?v=8RmBlI7cYEc), 06.03.2014; по описанию автора курс создан при участии Japan Foundation и Open University of Japan на основе Marugoto Starter A1. Цель: приветствие, начальная коммуникация, ориентир N5.
- Решение: доработать — просмотреть целиком, оценить естественность, качество звука и изображения, наличие японского текста, субтитров и таймкодов и соответствие упражнению. Лицензия на скачивание и распространение не подтверждена; путь и хеш отсутствуют. Использовать ссылку или официальное встраивание при соблюдении условий платформы; поток не скачивался. Роль: дополняет грамматику Irodori контекстом, возможное тематическое дублирование не проверено.

### VID-02 — Erin’s Challenge

- Тип: видео и учебные задания Japan Foundation, [официальное описание](https://www.jpf.go.jp/e/project/japanese/education/resource/index.html). Начальный уровень; диалоги для общения в школьных и жизненных ситуациях. Решение: доработать — проверить конкретный эпизод, звук, субтитры, таймкоды, актуальность и права перед назначением в уроке. Ссылка только; лицензия на скачивание и распространение не установлена, хеша нет. Возможен тематический повтор с VID-01.

### TXT-01 — Beginning Japanese for Professionals, Book 1

- Тип: открытый учебник для начинающих, [каталог BCcampus](https://opentextbc.ca/oerdiscipline/chapter/japanese/); в каталоге указан CC BY-NC и сопровождающее аудио. Цель: коммуникация в Японии и на работе. Решение: доработать — до импорта проверить лицензию непосредственно в выбранной версии и отдельно для аудио и сторонних элементов, указание авторства, качество и соответствие урокам. Пока только ссылка; конкретный файл и его хеш отсутствуют, права перераспространения отдельных компонентов не установлены.

## Озвучка Sensei

Две авторские реплики сцены и три авторских задания «Напитки в кафе» синтезированы локально через VOICEVOX Core 0.17.1. Использована модель `n0.vvm` из VOICEVOX Nemo Engine 0.26.0, голос 女声1（ノーマル）, стиль 10005. Кредит в приложении и выпуске — **VOICEVOX Nemo**. Условия разрешают использование озвучки с кредитом и запрещают её использование в машинном обучении. [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/) · [Выпуск Nemo Engine](https://github.com/VOICEVOX/voicevox_nemo_engine/releases/tag/0.26.0) · [Выпуск Core](https://github.com/VOICEVOX/voicevox_core/releases/tag/0.17.1).

В `knowledge/sensei-dictation.json` зарегистрированы шесть авторских диктантов по темам кафе и встречи. Использованы два голоса VOICEVOX Nemo, стили 10005 и 10001, с кредитом в приложении. По запросам движка сверено звучание 23 допустимых форм записи. В манифесте указаны тексты, варианты записи, длительность и SHA-256 каждого MP3. Озвучка служит для прослушивания. [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/).

В `knowledge/sensei-comprehension.json` зарегистрированы шесть авторских заданий на понимание речи. Три коротких разговора озвучены двумя голосами VOICEVOX Nemo, стили 10005 и 10001. Ещё три задания используют одну реплику. Манифест содержит японские расшифровки, русские переводы, проверенные ответы и типичные ошибки, длительность и SHA-256 каждого MP3. Основание для приёмки записано по каждому фрагменту в реестре источников. [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/).

В `knowledge/sensei-retell.json` зарегистрированы шесть авторских ситуаций для краткого пересказа. В каждом задании две реплики VOICEVOX Nemo служат как общей записью, так и отдельными фрагментами для разбора. Манифест содержит тексты, перевод, критерии по двум деталям, проверенные формулировки, длительность и SHA-256 всех 18 MP3. [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/).

В `knowledge/sensei-listening-translations.json` зарегистрированы полные русские переводы трёх заданий с выбором ответа и шести диктантов. Переводы привязаны к версии, идентификатору и точной японской расшифровке исходной реплики. У каждого перевода есть проверенная позиция и контрольная сумма в реестре. Языковые пояснения диктанта выделены отдельно, чтобы ученик сам решал, когда открыть полный перевод.

В `knowledge/sensei-colloquial.json` зарегистрированы шесть авторских упражнений на разговорные сокращения. Для каждого сопоставления озвучены сокращённая реплика и её полная форма. Манифест хранит расшифровки, длительность и SHA-256 всех 12 MP3. Грамматические соответствия сверены по учебным материалам. [The Japan Forum, «Звуковые изменения»](https://www.tjf.or.jp/hidamari/9_jugyou/jugyou20_1.html) · [Japanavi, урок 10](https://japanavi-talk.com/material/bunpo_chukyu10/) · [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/).

В `knowledge/sensei-noise.json` зарегистрированы шесть авторских заданий с синтетическим фоном кафе, станции и улицы. Для каждой пары используется одна исходная реплика VOICEVOX Nemo. Фоновый слой собран из синтетических сигналов. Манифест содержит расшифровки, целевое отношение речи к шуму, длительность и SHA-256 всех 12 MP3. [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/).

В `knowledge/sensei-listening.json` перечислены точные расшифровки, длительность и SHA-256 пяти файлов `public/audio/cafe-*.mp3`. Записи преобразованы из моно PCM 24 кГц в моно MP3 48 кбит/с. Задания зарегистрированы по точным позициям в `knowledge/sources.json`.

В `knowledge/sensei-conversation.json` зарегистрированы три авторских шага разговора. Начало и завершение используют прежние записи. Два уточнения о заказе навынос и сахаре озвучены тем же локальным VOICEVOX Nemo, стиль 10005. В манифесте указаны тексты, длительности и SHA-256 новых MP3. [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/).

В `knowledge/sensei-conversation-voices.json` зарегистрированы четыре записи тех же авторских реплик в исполнении VOICEVOX Nemo 男声1（ノーマル）, стиль 10001. Манифест связывает записи с исходным текстом и хранит длительность и SHA-256 каждого MP3. В приложении рядом с выбором голоса указан кредит VOICEVOX Nemo. [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/).

Варианты заказа, подсказки, учебное меню и реплики уточнения в `lib/sensei-free-order.mjs` авторские. Японские приветствие, вопросы сотрудника и завершение берутся из прежней сцены с озвучкой VOICEVOX Nemo.

Короткие задания по напиткам и количеству, подаче и сахару для разбора разговора авторские. Три контрастных упражнения и объяснения находятся в `lib/sensei-conversation-review.mjs`.

Три авторские ситуации для отложенной проверки Sensei находятся в `lib/sensei-conversation-transfer.mjs`. Киоск, место у музея и встреча проверяют тот же смысл на других условиях. Разбор японских вариантов использует логику свободного заказа и показывает авторский пример после верного ответа.

Сцена «Встреча у станции» в `knowledge/sensei-meeting.json` использует авторские японские реплики, русский перевод и два голоса VOICEVOX Nemo. Манифест и реестр содержат длительности и SHA-256 поставляемых записей. Упражнения по разбору этой сцены находятся в `lib/sensei-conversation-review.mjs`. [Условия использования озвучки](https://voicevox.hiroshiba.jp/nemo/term/).

В `knowledge/sensei-clarification-audio.json` зарегистрированы 14 авторских ответов на вопросы в кафе и у станции. Каждый ответ имеет японский текст, русский перевод и две локально синтезированные записи VOICEVOX Nemo, стили 10005 и 10001. В манифесте указаны тексты, длительности и контрольные суммы записей. [Условия использования озвучки](https://voicevox.hiroshiba.jp/nemo/term/).

В `knowledge/sensei-phrase-parts.json` зарегистрированы 32 фрагмента восьми длинных реплик из тех же записей VOICEVOX Nemo, по две части для каждого из двух голосов. Манифест связывает фрагменты с файлами полных реплик и фиксирует точный текст, длительность и SHA-256. [Условия использования озвучки](https://voicevox.hiroshiba.jp/nemo/term/).

В `knowledge/sensei-pronunciation.json` зарегистрированы 14 авторских образцов учебного ответа для кафе и встречи. Записи VOICEVOX Nemo, стиль 10005, подготовлены в моно PCM 16 кГц для прослушивания и детерминированного акустического сравнения. Манифест содержит японский текст, чтение, перевод, длительность и SHA-256 каждого WAV. [Условия использования озвучки](https://voicevox.hiroshiba.jp/nemo/term/).

Для повтора рядом с диктором в `sensei-pronunciation-v2` добавлены 28 дорожек на скоростях 0,75× и 1,15×. Они получены из 14 поставляемых записей VOICEVOX Nemo с помощью `atempo` в FFmpeg 9.0.2. В манифесте указаны изменённый темп, длительность и SHA-256. В тренажёре сохраняется атрибуция, запись используется для прослушивания и детерминированного акустического сравнения. [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/).

Отложенные упражнения по встрече в `lib/sensei-conversation-transfer.mjs` используют авторские ситуации и варианты ответа. Условия переносят выбор места, времени и подтверждение из разговора у станции в ситуации встречи у библиотеки и вечерней встречи.

Адаптивное аудирование использует тот же локальный синтез для 45 авторских записей из `knowledge/recovery-listening.json`. Использованы стили VOICEVOX Nemo 10005, 10001, 10007 и 10000. В заданиях на сравнение источников сообщения озвучены разными голосами. В манифесте указаны тексты, длительности и SHA-256 каждого MP3. Эти записи предназначены для прослушивания в курсе и проверках понимания. [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/).

## Живые образцы для фонетики

В `knowledge/phonetics.json` зарегистрированы шесть записей **Fukujinzuke / Lingua Libre** с лицензией **CC BY 4.0**. Для каждого слова сохранены страница источника, SHA-256 и интервал целевого звука. Оригинальные файлы и официальные транскоды преобразованы в WAV PCM, 16 кГц, моно. При прослушивании фрагмент вырезается по размеченному интервалу. [Условия CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Для каждого из шести образцов подготовлены варианты темпа 0,75× и 1,15×. FFmpeg 9.0.2 применяет `atempo` с сохранением высоты тона. Манифест фиксирует SHA-256 и длительность каждого из двенадцати производных WAV. Тренажёр воспроизводит тот же вариант, с которым сервер ищет эхо.

- Короткое и долгое «а». [おばさん](https://commons.wikimedia.org/wiki/File:LL-Q5287_(jpn)-Fukujinzuke-%E3%81%8A%E3%81%B0%E3%81%95%E3%82%93.wav) · [お婆さん](https://commons.wikimedia.org/wiki/File:LL-Q5287_(jpn)-Fukujinzuke-%E3%81%8A%E5%A9%86%E3%81%95%E3%82%93.wav).
- Короткое и долгое «и». [おじさん](https://commons.wikimedia.org/wiki/File:LL-Q5287_(jpn)-Fukujinzuke-%E3%81%8A%E3%81%98%E3%81%95%E3%82%93.wav) · [おじいさん](https://commons.wikimedia.org/wiki/File:LL-Q5287_(jpn)-Fukujinzuke-%E3%81%8A%E3%81%98%E3%81%84%E3%81%95%E3%82%93.wav).
- Короткая и долгая смычка перед «т». [音](https://commons.wikimedia.org/wiki/File:LL-Q5287_(jpn)-Fukujinzuke-%E9%9F%B3.wav) · [夫](https://commons.wikimedia.org/wiki/File:LL-Q5287_(jpn)-Fukujinzuke-%E5%A4%AB.wav).

В версии `phonetics-v3` добавлены четыре изолированных слова **Fukujinzuke / Lingua Libre**, **CC BY 4.0**. Из оригинальных WAV подготовили моно PCM 16 кГц. На спектрограмме выбрали два гласных ядра, а относительную высоту сверили в Praat. [雨](https://commons.wikimedia.org/wiki/File:LL-Q5287_(jpn)-Fukujinzuke-%E9%9B%A8.wav) · [飴](https://commons.wikimedia.org/wiki/File:LL-Q5287_(jpn)-Fukujinzuke-%E9%A3%B4.wav) · [箸](https://commons.wikimedia.org/wiki/File:LL-Q5287_(jpn)-Fukujinzuke-%E7%AE%B8.wav) · [橋](https://commons.wikimedia.org/wiki/File:LL-Q5287_(jpn)-Fukujinzuke-%E6%A9%8B.wav).

Четыре фразы **Lami / Lux Japanese Speech Corpus**, **CC BY 4.0**, прочитаны по текстам ITA. Исходные WAV 96 кГц преобразованы в моно PCM 16 кГц. В каждой записи размечены два звучащих участка у конца фразы. Сохранили исходное движение голоса. [Источник и условия встраивания](https://huggingface.co/datasets/Lami/Lux-Japanese-Speech-Corpus/blob/3f8a7c0922bb078bff2b2b596053acbea74a2e41/README.md) · [Тексты ITA](https://github.com/mmorise/ita-corpus).

- Вопрос и сообщение. [RECITATION324_060](https://huggingface.co/datasets/Lami/Lux-Japanese-Speech-Corpus/blob/3f8a7c0922bb078bff2b2b596053acbea74a2e41/data/raw/ita_recitation/RECITATION324_060.wav) · [RECITATION324_121](https://huggingface.co/datasets/Lami/Lux-Japanese-Speech-Corpus/blob/3f8a7c0922bb078bff2b2b596053acbea74a2e41/data/raw/ita_recitation/RECITATION324_121.wav).
- Предположение и сообщение. [RECITATION324_229](https://huggingface.co/datasets/Lami/Lux-Japanese-Speech-Corpus/blob/3f8a7c0922bb078bff2b2b596053acbea74a2e41/data/raw/ita_recitation/RECITATION324_229.wav) · [RECITATION324_049](https://huggingface.co/datasets/Lami/Lux-Japanese-Speech-Corpus/blob/3f8a7c0922bb078bff2b2b596053acbea74a2e41/data/raw/ita_recitation/RECITATION324_049.wav).

В F6-03d эти же четыре поставляемые фразы служат образцами темпа. Время и тихие паузы показываются отдельно. Порог в 250 мс используется для отображения пауз в этом упражнении. При повторении одинакового текста относительный темп оценивается по отношению суммарного времени звучащих участков. Оценка беглости в спонтанной речи включает дополнительные признаки. [Исследование компонентов беглости](https://www.cambridge.org/core/journals/studies-in-second-language-acquisition/article/multidimensionality-of-second-language-oral-fluency-interfacing-cognitive-fluency-and-utterance-fluency/517AD8890EBDEA32B3557891B6D589E8) · [Метаанализ восприятия беглости](https://doi.org/10.1111/modl.12706).

В F6-08a из этих четырёх записей получены восемь дорожек со скоростями 0,75× и 1,15×. FFmpeg 9.0.2 с `atempo` изменил темп. В каждой дорожке после выравнивания проверены измерительные интервалы и направление высоты. Файлы остаются под CC BY 4.0 с атрибуцией Lami / Lux, изменённый темп и SHA-256 указаны в [каталоге фонетики](knowledge/phonetics.json). [Документация FFmpeg](https://ffmpeg.org/ffmpeg-filters.html#atempo).

В F6-04l паузы от 400 мс в самостоятельной реплике показываются как акустические наблюдения. Для локальной некоммерческой проверки использованы отдельные дорожки естественных тематических бесед IngCrowd с разметкой ELAN по CC BY-NC 4.0, ревизия `e2eed8769400269f20821deb0e47e68b40012e8b`. В поставку эти WAV не входят. [Корпус IngCrowd](https://huggingface.co/datasets/IngCrowd/japanese-themed-dialogue) · [Публикация издателя](https://www.ingcrowd.jp/hugging-face-japanese-dialogue-datasets/) · [Метаанализ по порогам тихих пауз](https://doi.org/10.1111/modl.12706).

Для локальной проверки F6-04m использованы синтез Microsoft SAPI Irina и Open JTalk Mei, а также склейки согласованных записей разных дикторов. Записи приведены к моно PCM 16 кГц, края обрезаны, между частями вставлена тишина известной длины. Тестовые WAV хранятся вне поставки. [Open JTalk](https://open-jtalk.sourceforge.net/) · [こんにちは, Fukujinzuke, CC BY 4.0](https://commons.wikimedia.org/wiki/File%3ALL-Q5287_%28jpn%29-Fukujinzuke-%E3%81%93%E3%82%93%E3%81%AB%E3%81%A1%E3%81%AF.wav) · [はい, Fukujinzuke, CC BY 4.0](https://commons.wikimedia.org/wiki/File%3ALL-Q5287_%28jpn%29-Fukujinzuke-%E3%81%AF%E3%81%84.wav) · [おはようございます, Fukujinzuke, CC BY 4.0](https://commons.wikimedia.org/wiki/File:LL-Q5287_(jpn)-Fukujinzuke-%E3%81%8A%E3%81%AF%E3%82%88%E3%81%86%E3%81%94%E3%81%96%E3%81%84%E3%81%BE%E3%81%99.wav) · [Кофе, Сергей Сахно и Vion Nicolas, CC BY 3.0 US](https://commons.wikimedia.org/wiki/File%3ARu-%D0%BA%D0%BE%D1%84%D0%B5.ogg) · [Белый чай, Aleksey Pogrebnoj-Alexandroff, CC BY-SA 3.0](https://commons.wikimedia.org/wiki/File%3ARu-%D0%B1%D0%B5%D0%BB%D1%8B%D0%B9_%D1%87%D0%B0%D0%B9.ogg).

Для приёмки F6-07a взяты дополнительные изолированные слова Tofugu и WaniKani под CC BY-SA 4.0, пара Kanji alive в производных Kitsunebi с атрибуцией CC BY 4.0 и другие дубли Fukujinzuke из Lingua Libre. Независимые фразовые записи взяты из Hadou Voice Dataset и Lami/Lux. Исходные и приведённые к 16 кГц файлы сверены по SHA-256 по манифестам приёмки. Дополнительные записи использованы локально. [Tofugu / WaniKani](https://github.com/tofugu/japanese-vocabulary-pronunciation-audio/tree/9725e0e7d628ab616e8b14e126d3daa33eba8d36) · [Kanji alive](https://github.com/kanjialive/kanji-data-media) · [Атрибуция Kitsunebi](https://www.kitsunebi.study/licenses/) · [Fukujinzuke](https://commons.wikimedia.org/wiki/File:LL-Q5287_(jpn)-Fukujinzuke-%E5%8F%94%E6%AF%8D%E3%81%95%E3%82%93.wav) · [Hadou](https://huggingface.co/datasets/hadou1225/Hadou-Voice-Dataset) · [Lami/Lux](https://huggingface.co/datasets/Lami/Lux-Japanese-Speech-Corpus/blob/3f8a7c0922bb078bff2b2b596053acbea74a2e41/README.md).

Для F6-07b проверен переход с русского на японский в непрерывном рассказе Стива Кауфмана, запись Wikitongues, CC BY-SA 4.0. Из производной записи Commons взят диапазон `543.035–552.535` с. Звук приведён к моно PCM 16 кГц, SHA-256 файла WAV `0fc4173a91db2f85d45972c7c2db9aad048a7a21481b39cc31697f572525e858`. Короткая вырезка `546.735–549.835` с имеет SHA-256 `e7014e02a749025be6c7aca83cee06c2a5153288f4efd781d0897f7597c80193`. Записи использованы локально. [Видеозапись и атрибуция](https://commons.wikimedia.org/wiki/File%3ASteve_speaking_English%2C_Mandarin%2C_Spanish%2C_Arabic%2C_Portuguese%2C_Russian%2C_Japanese%2C_and_French.webm).

Контроль JA → RU для v0.2.69 смонтирован из двух разнесённых отрезков той же записи. После японского отрезка `548.140–552.535` с вставлено 120 мс тишины, затем русский отрезок `441.595–448.145` с. SHA-256 итогового моно PCM 16 кГц `cf9d41bc1f3680e9dd505811a3e6fb2d46fa5582224b8b047e1364a33e7eae4e`. Этот монтаж использован только как технический контроль порядка языков. [Оригинал Wikitongues, CC BY-SA 4.0](https://commons.wikimedia.org/w/index.php?oldid=1265285314).

## Порядок повторной проверки

Перед повторной загрузкой вычислить SHA-256 имеющегося файла и сравнить с каталогом; при совпадении не скачивать повторно. При несовпадении сохранить имеющийся файл и отдельно выяснить причину и версию у издателя. Перед выпуском провести пофрагментную проверку японского, ответов, доступности и прав; спорные единицы не публиковать. Бесплатность доступа сама по себе не означает разрешения на распространение или переработку.

## Произношение в словаре

`knowledge/glossary-audio.json` содержит 44 локальные записи. Для 31 слова или выражения и девяти форм сверены словарные чтения с каной VOICEVOX Nemo. Четыре частицы озвучены внутри сверенных реплик `public/course.json`, с указанием урока и номера примера. Записи подготовлены голосом 女声1（ノーマル）, стиль 10005, VOICEVOX Nemo 0.26.0. Для каждого файла записаны текст, длительность и SHA-256. Поставляются моно MP3 24 кГц, 48 кбит/с.

Для примера в контексте Sensei используется запись того шага сцены, который указан в словарной статье. В панели виден кредит VOICEVOX Nemo. Условия разрешают использование с указанием источника и запрещают использование в машинном обучении. Звучание служит синтезированным образцом для прослушивания. [Манифест](knowledge/glossary-audio.json) · [Реестр допусков](knowledge/sources.json) · [Условия VOICEVOX Nemo](https://voicevox.hiroshiba.jp/nemo/term/).

## Словарное тональное ударение UniDic

В `knowledge/glossary-accent.json` хранится выборка из 23 строк `lex.csv` UniDic для современного письменного японского, выпуск 2025.12. Каждая позиция содержит порядковый номер строки, идентификаторы, написание, лемму, часть речи, чтение, произношение и исходное поле `aType`. Словарь показывает относительную высоту отдельных мор, используя фонетическую форму. Например, кана さとう остаётся чтением статьи, а в схеме さとー видно, что долгий звук занимает отдельную мору. Ровный тип и падение после последней моры различаются в описании. [Издание NINJAL](https://clrd.ninjal.ac.jp/unidic/back_number.html) · [Поля словаря](https://clrd.ninjal.ac.jp/unidic/faq.html) · [Различие 橋 и 端](https://www.keio.ac.jp/ja/st/research/kyurizukai/26_sugiyama-1/).

Выборка распространяется по модифицированной BSD. Из центрального каталога официального полного архива проверен список 20 файлов. Сведения об авторстве находятся в оригинальном README, а условия — в BSD и COPYING. Все три файла входят в сборку. SHA-256 `lex.csv` указан в манифесте. Для 雨, 飴, 箸 и 橋 используются прежние подготовленные записи Fukujinzuke / Lingua Libre. На кнопке воспроизведения виден кредит со ссылкой на оригинал. [Выборка](knowledge/glossary-accent.json) · [BSD](knowledge/unidic-cwj-BSD.txt) · [COPYING](knowledge/unidic-cwj-COPYING.txt) · [README выпуска](knowledge/unidic-cwj-README.md) · [Озвучки Lingua Libre](knowledge/phonetics.json).

## Словарь в примерах N4 и N3

Русские объяснения и японские определения написаны для NihongoAI. Каждый пример взят из авторского блока «Практики восстановления». Запись содержит идентификатор и версию блока, указатель на поле в каталоге и SHA-256 примера. При смене блока или примера привязка требует повторной сверки. [Словарная выборка](knowledge/glossary-recovery.json) · [Реестр допусков](knowledge/sources.json).

- N4, позиции `/blocks/13`, `/blocks/15`, `/blocks/16` и `/blocks/18` в учебном каталоге. Чтения и значения сверены для 延期する, 遠慮する, 工事中 и 立入禁止. [延期](https://kotobank.jp/word/%E5%BB%B6%E6%9C%9F-447455) · [遠慮](https://kotobank.jp/word/%E9%81%A0%E6%85%AE-38418) · [工事中](https://kotobank.jp/word/%E5%B7%A5%E4%BA%8B%E4%B8%AD-11541) · [立入禁止](https://ind.nihongodecarenavi.jp/sp/jpn/entry_4578.html).
- N3, позиции `/blocks/21`, `/blocks/23`, `/blocks/24` и `/blocks/27`. Чтения и значения сверены для 予習, きっかけ, 承知する и 引き継ぐ. [予習](https://kotobank.jp/word/%E4%BA%88%E7%BF%92-654293) · [きっかけ](https://kotobank.jp/word/%E5%88%87%E6%8E%9B-2027888) · [承知](https://kotobank.jp/word/%E6%89%BF%E7%9F%A5-532501) · [引き継ぐ](https://kotobank.jp/jazhword/%E5%BC%95%E3%81%8D%E7%B6%99%E3%81%90).

## Грамматические пояснения к абзацам Word

Пояснения и примеры NihongoAI связаны с шестью позициями по SHA-256 издания, номеру абзаца и SHA-256 фрагмента. Допущенный оригинал читается из локального профиля. В поставку входят авторские пояснения и каталог координат. [Авторские пояснения](knowledge/library-grammar.json) · [Координаты и атрибуция](knowledge/reference-docx-coverage.json) · [Реестр](knowledge/sources.json).

- Konomi Book 1, абзац 1537. Указательные слова при существительном. [Издание Portland State University](https://pdxscholar.library.pdx.edu/pdxopen/6/).
- Irodori Starter X, абзац 1115. Приглашение с ～ませんか. Irodori Elementary 2 Z, абзацы 258, 691 и 1224. Причина, отрицательное намерение и запрет. Irodori Pre-Intermediate ZZ, абзац 1811. Вежливое обозначение своего действия. [Рабочие материалы Japan Foundation](https://www.irodori.jpf.go.jp/en/resources.html).

Для ориентиров чтения в том же манифесте указаны проверенные диапазоны UTF-16 с исключённой правой границей. Irodori Starter X, абзац 1115 — [3, 21). Irodori Elementary 2 Z, абзацы 258, 691 и 1224 — [5, 25), [5, 26) и [14, 28). Irodori Pre-Intermediate ZZ, абзац 1811 — [31, 40). В диапазоны входят японская реплика или выбранный вариант ответа. Редакторский ориентир описывает этот пример. Числа разметки относятся к позициям знаков, а подтверждения из уроков — к точным парам написания и чтения. [Пояснения и диапазоны](knowledge/library-grammar.json).

## Авторские вопросы на понимание Word

Пять вопросов NihongoAI опираются на уже сверенные диапазоны Irodori. В Starter X, абзац 1115, проверяется смысл приглашения. В Elementary 2 Z, абзацы 258, 691 и 1224, проверяются причина, намерение и смысл запрета. В Pre-Intermediate ZZ, абзац 1811, проверяется наиболее формальная формула о своём действии. Варианты ответов и разбор написаны для NihongoAI. Японские примеры читаются из допущенного оригинала в локальном профиле. [Вопросы и диапазоны](knowledge/library-reading-practice.json) · [Реестр](knowledge/sources.json).

У каждого исходного вопроса есть авторская повторная проверка. В новых ситуациях ученик читает приглашение в океанариум, объяснение о закрытой библиотеке, намерение обойтись без велосипеда, запрет телефонного звонка и деловое сообщение об отправке заявления. Конструкции соответствуют исходным вопросам. Новые японские фразы, вопросы и разборы написаны для NihongoAI. [Повторные проверки](knowledge/library-reading-practice.json).

Для пяти разборов написаны отдельные карточки NihongoAI с японским примером, русским переводом и кратким пояснением конструкции. Ссылка кандидата ведёт к сохранённой ошибке при действующем допуске к соответствующему абзацу Word. В очередь повторений после подтверждения попадает авторский текст карточки. [Карточки](knowledge/library-reading-practice.json) · [Реестр](knowledge/sources.json).

В пяти допущенных абзацах Irodori сверены точные позиции конструкций для перехода из выделения к грамматике. В поставке записаны координаты, хеши абзацев и авторские пояснения. Японский оригинал открывается из допущенной копии Word. [Пояснения и координаты](knowledge/library-grammar.json).
