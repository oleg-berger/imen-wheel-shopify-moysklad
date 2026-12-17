# IMÉN Wheel · Shopify и МойСклад

**Следующая версия.** [Техническое задание на новогоднюю акцию 2026](docs/imen-wheel-spec.ru.md) описывает правила розыгрыша, выдачу призов, панель управления и сценарии приёмки. Ниже описана текущая тестовая реализация.

Покупатель открывает колесо на странице благодарности или статуса оплаченного тестового заказа Shopify. При добавлении физического приза в заказ Shopify пересчитывает его со скидкой. Интеграция принимает подписанные события `orders/paid` и `orders/edited`, а PHP-worker создаёт или обновляет документ в тестовом МойСклад. Для заказа в EUR обработчик сверяет позиции и итог в валюте оплаты.

| Каталог | Содержимое |
| --- | --- |
| [imen-wheel-test](imen-wheel-test/) | Приложение Shopify, расширения страниц заказа, функция скидок, Cloudflare Worker и тесты колеса |
| [integration](integration/) | Изолированный Laravel-сервис, очередь SQLite, сопоставления товаров и проверка связи с обоими API |
| [assets](assets/), [sections](sections/) и [templates](templates/) | Файлы колеса для темы Shopify, включая шаблон страницы `wheel-of-fortune` |
| [wheel-demo.html](wheel-demo.html) | Автономная демонстрация для браузера |

Порядок запуска колеса и параметры расширений описаны в [руководстве приложения](imen-wheel-test/DEMO.md). Для PHP-сервиса см. [запуск и проверку интеграции](integration/docs/shopify-test/README.md).

Перед подключением приложения замените значение из нулей в `client_id` в [shopify.app.toml](imen-wheel-test/shopify.app.toml) и `SHOPIFY_API_KEY` в [wrangler.jsonc](imen-wheel-test/worker/wrangler.jsonc) на один и тот же публичный Client ID приложения Shopify. Секрет приложения колеса хранится в Cloudflare Worker secrets, доступы PHP-сервиса — в его локальном `tmp/shopify-local/.env`.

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
