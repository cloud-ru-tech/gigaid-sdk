# GigaID SDK

Репозиторий для разработки и публикации **GigaID SDK** — набора инструментов для
интеграции авторизации через GigaID в приложения партнёров. Планируется публичный
npm-пакет с API OAuth 2.0 / OpenID Connect и PKCE;
будет предоставляться отдельный готовый браузерный runtime для подключения.

## Структура

- `packages/gigaid-sdk` — исходники **публикуемого** npm-пакета
  `@cloud-ru/gigaid-sdk`. После сборки `dist/esm` и `dist/cjs` предназначены для
  потребителей пакета.
- `playground` — **локальная** HTML-страница для ручной проверки браузерной
  сборки. Не публикуется отдельно и не является публичным демо-сайтом.
- `rspack.config.ts` — сборка только для локального playground; выходной файл
  `dist/gigaid-sdk.js` не входит в npm-пакет.
- `pnpm-workspace.yaml` и `lerna.json` — управление пакетами в монорепозитории
  и их версиями/публикацией.

Корневой `package.json` содержит `private: true`: корень не публикуется. Для
публичной публикации используется манифест `packages/gigaid-sdk/package.json`.
Публикация в npm запланирована после реализации API и настройки доступа к registry.

## Разработка

Для работы нужны Node.js, pnpm и доступ к npm registry с используемыми пакетами.

```bash
pnpm install
pnpm start:https
```

## Сборка и публикация

```bash
pnpm build:package  # Сборка npm SDK: ESM + CJS + декларации TypeScript
pnpm pack:check     # Просмотр состава пакета без публикации
```

Публикация после настройки registry и авторизации: `pnpm lerna:version`,
затем `pnpm lerna:publish` для пакетов, на которые созданы Git-теги.

## NPM scripts

- `start:https` — локальный HTTPS playground на Rspack (порт `3001`).
- `build` — локальный браузерный бандл в `dist/gigaid-sdk.js`, **не** npm-сборка.
- `clean:dist` — удалить артефакты npm SDK.
- `build:packages:esm` / `build:packages:cjs` — TypeScript-сборки SDK.
- `build:ts` — обе TypeScript-сборки SDK.
- `build:package` / `build:packages` — полная npm-сборка SDK.
- `pack:check` — проверить состав npm-пакета.
- `lerna:list` / `lerna:version` / `lerna:publish` — пакеты, версии, публикация.
- `deps` / `reinstall` — установка / переустановка зависимостей.
- `tsc` / `eslint:fix` — TypeScript-проверка / исправление ESLint.
