# Личный сервер NihongoAI

Серверный режим рассчитан на один учебный профиль. Компьютер и телефон подключаются к одному HTTPS-адресу, используют общий прогресс и входят с одним паролем. Caddy выдаёт и обновляет сертификат. PostgreSQL хранит данные в отдельном томе Docker и доступен приложению во внутренней сети Docker.

## Запуск в домашней сети

Для запуска через Wi-Fi задайте в `.env` адрес компьютера в `NIHONGO_LAN_IP`, а в `NIHONGO_DOMAIN` укажите тот же адрес с портом `8443`. Сгенерируйте три разных пароля так же, как при развёртывании ниже. Запустите `docker compose -f compose.yaml -f compose.local.yaml up -d --build --wait`. В этом режиме Caddy принимает подключения только на указанном IP и порту 8443. Переадресация портов на роутере не нужна.

Выгрузите публичный сертификат локального центра Caddy командой `docker compose -f compose.yaml -f compose.local.yaml cp caddy:/data/caddy/pki/authorities/local/root.crt nihongoai-local.crt`. Передайте этот сертификат только на свои устройства и добавьте его в доверенные сертификаты. После этого откройте `https://<NIHONGO_LAN_IP>:8443` с устройства в той же сети. Вход — `nihongo` и значение `NIHONGO_PASSWORD`.

## Развёртывание

Понадобятся Linux-сервер с Docker Compose, `openssl` и DNS-имя, которое указывает на сервер. Разрешите входящие TCP-подключения к портам 80 и 443. Скопируйте папку `NihongoAI-v0.1` на сервер без `.local`, `backups`, `profiles` и `materials/originals`. Выполняйте следующие команды из папки проекта. Замените `study.example.org` на свой домен.

```bash
(
  umask 077
  set -eC
  printf 'NIHONGO_DOMAIN=%s\nNIHONGO_PASSWORD=%s\nNIHONGO_DB_PASSWORD=%s\nPOSTGRES_PASSWORD=%s\n' \
    'study.example.org' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env
)
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
```

На телефоне откройте `https://study.example.org`. Во всплывающем окне используйте имя `nihongo` и значение `NIHONGO_PASSWORD` из `.env`. Сохраните этот пароль в менеджере паролей. Для быстрого запуска добавьте сайт на главный экран через меню браузера.

Нативный клиент может использовать тот же HTTPS-адрес. Для запросов HTTP Basic передавайте имя `nihongo` и личный пароль, введённый владельцем, и храните его в системном хранилище учётных данных. Ключи базы нужны только контейнерам сервера.

- `GET /api/session` возвращает открытые данные курса и текущее состояние профиля.
- `POST /api/attempts` принимает JSON с полями `requestId`, `exerciseId`, `mode`, `answer`. При повторной отправке одной попытки используйте тот же UUID в `requestId`. Допустимые значения `mode` — `lesson`, `diagnostic`, `review`.
- `GET /api/progress/export` скачивает историю профиля в JSON.

## Перенос локального профиля

Скачайте историю в локальном NihongoAI через «Прогресс» → «Скачать историю». Скопируйте JSON на сервер и выполните импорт до записи первых попыток в серверный профиль.

```bash
docker compose exec -T app node scripts/import-progress.mjs - < nihongoai-progress.json
```

Сверьте диагностику, очередь и число попыток на телефоне. Повторный запуск с той же выгрузкой сразу после переноса пропускает уже перенесённые данные. Если в целевом профиле появилась другая история, команда прекращает работу до записи.

В PostgreSQL доступны уроки, диагностика, очередь ошибок и история учебных попыток. Карточки FSRS доступны в локальной версии SQLite. Если экспорт уже содержит карточки или их повторения, импорт остановится до любых изменений профиля.

## Резервная копия

```bash
(umask 077; docker compose exec -T db pg_dump -U postgres -d nihongoai > "nihongoai-$(date +%F-%H%M%S).sql")
```

Храните копию отдельно от сервера. Для проверки восстановления используйте отдельную установку с уже созданной ролью `nihongoai` и пустой базой `nihongoai`, до первого запуска приложения в этой установке. Загрузите SQL через `docker compose exec -T db psql -v ON_ERROR_STOP=1 -U postgres -d nihongoai < backup.sql`, затем запустите приложение и сверьте выгрузку истории. Для обновления приложения используйте `docker compose up -d --build --wait`. Том `postgres-data` содержит рабочую историю.
