# IMÉN Wheel · Shopify и МойСклад

**Рождественская акция IMÉN Christmas 2026.** В [ТЗ](docs/imen-wheel-spec.ru.md) описаны правила. В [руководстве по запуску](docs/imen-wheel-operations.ru.md) собраны настройки dev, вход в панель, подключение Telegram и проверки перед выпуском. [Отчёт о проверках](docs/imen-wheel-acceptance.ru.md) отделяет локальные результаты от приёмки в магазине.

Новые оплаченные заказы получают одну попытку за каждые полные 60 € товаров после скидок. Начальный фонд составляет 152 попытки. Администратор может его пополнить. Колесо доступно на страницах благодарности и статуса заказа. Если покупатель закрыл страницу, сервер разыгрывает остаток самостоятельно. Физические подарки сразу добавляются бесплатно в оплаченный заказ. Карты дают одноразовые промокоды Shopify на 90 дней.

Колесо работает через Shopify. За перенос в МойСклад GR отвечает действующий `service.imen`. Параллельный запуск обработчика из `integration/` для этой акции запрещён из-за риска повторной записи.

| Каталог | Содержимое |
| --- | --- |
| [imen-wheel-test](imen-wheel-test/) | Приложение Shopify, расширения страниц заказа, панель, Cloudflare Worker и тесты колеса |
| [integration](integration/) | Изолированный Laravel-сервис, очередь SQLite, сопоставления товаров и проверка связи с обоими API |
| [assets](assets/), [sections](sections/) и [templates](templates/) | Файлы колеса для темы Shopify, включая шаблон страницы `wheel-of-fortune` |
| [wheel-demo.html](wheel-demo.html) | Автономная демонстрация для браузера |

[Старая демонстрация](imen-wheel-test/DEMO.md) и [инструкция для изолированного PHP-стенда](integration/docs/shopify-test/README.md) сохранены для справки. Их правила не применяются в рождественской акции.

Для основного магазина используйте [отдельную сборку вне Git](docs/imen-wheel-operations.ru.md#6-сборка-вне-git). В локальной копии для dev замените значение из нулей в `client_id` в [shopify.app.toml](imen-wheel-test/shopify.app.toml) и `SHOPIFY_API_KEY` в [wrangler.jsonc](imen-wheel-test/worker/wrangler.jsonc) на один и тот же публичный Client ID приложения Shopify. Секрет приложения колеса хранится в Cloudflare Worker secrets, доступы PHP-сервиса — в его локальном `tmp/shopify-local/.env`.

### Локальные тесты

Для приложения используйте Node.js с поддержкой `node:sqlite` и npm. Из корня репозитория в PowerShell:

```powershell
Set-Location imen-wheel-test
npm ci
node --test tests/*.test.mjs
```

Для PHP-сервиса используйте PHP 8.3 и Composer. Включите расширения SQLite (`pdo_sqlite`), `fileinfo` и остальные расширения, указанные Composer при установке. Выполните команды из корня репозитория.

```powershell
Set-Location integration
composer install
php vendor/bin/phpunit
```
