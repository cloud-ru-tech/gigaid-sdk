# GigaID SDK и runtime

Монорепозиторий для разработки и публикации npm SDK и готового браузерного runtime
GigaID. SDK предназначен для приложений со своей сборкой, runtime — для подключения
через обычный `<script>` или ES-модуль. Доступны кнопка на Snack v2 и
`GigaIDAuthClient` для авторизации OAuth 2.0 / OpenID Connect с PKCE.
Вход запускается обработчиком `onClick`, переданным в кнопку или `renderButton`.

## Структура

- `packages/gigaid-sdk` — исходники **публикуемого** npm-пакета
  `@cloud-ru/gigaid-sdk`. После сборки `dist/esm` и `dist/cjs` предназначены для
  потребителей пакета. [README пакета](packages/gigaid-sdk/README.md).
- `packages/gigaid-runtime` — исходники **публикуемого** пакета
  `@cloud-ru/gigaid-runtime`. Содержит браузерную и ESM-сборки с одинаковым API.
  [Подключение runtime](packages/gigaid-runtime/README.md).
- `playground` — **локальная** HTML-страница для ручной проверки браузерной
  сборки. Не публикуется отдельно и не является публичным демо-сайтом.
- `rspack.config.ts` — сборка только для локального playground; выходной файл
  `dist/gigaid-sdk.js` не входит в npm-пакет.
- `packages/gigaid-runtime/rspack.config.ts` — сборка двух форматов runtime.
- `rspack.shared.ts` — общие настройки Rspack для playground и runtime:
  разрешение расширений, обработка TypeScript/JSX через SWC, встроенная обработка
  CSS Modules, включение стилей и шрифтов в JavaScript.
- `pnpm-workspace.yaml` и `lerna.json` — управление пакетами в монорепозитории
  и их версиями/публикацией.

Корневой `package.json` содержит `private: true`: корень не публикуется.
SDK и runtime публикуются по собственным манифестам `packages/*/package.json`.
Для публикации в npm требуется настроить доступ к registry.

## Разработка

Для работы нужны Node.js, pnpm и доступ к npm registry с используемыми пакетами.

```bash
pnpm install
pnpm start:https
```

## Сборка и публикация

```bash
pnpm build:packages      # Сборка SDK и runtime
pnpm build:package       # Только SDK: ESM + CJS + декларации TypeScript
pnpm build:runtime       # Только runtime: браузерный бандл + ESM + декларации
pnpm pack:check          # Сборка SDK и просмотр состава npm-пакета без публикации
pnpm pack:runtime:check  # Сборка runtime и просмотр состава npm-пакета без публикации
```

SDK собирается TypeScript-компилятором; CSS и шрифт копируются в оба формата.
Runtime собирается Rspack из `packages/gigaid-runtime/src/index.ts` и использует
SDK через workspace-зависимость. `build:runtime` сначала собирает SDK, затем
вызывает `build:runtime:bundle`; `build:packages` выполняет эти шаги без повторной
сборки SDK.

В `packages/gigaid-runtime/dist` формируются:

- `gigaid-runtime.js` — обычный браузерный скрипт с `window.GigaIdRuntime`;
- `gigaid-runtime.mjs` — ES-модуль с именованными экспортами;
- `index.d.ts` — декларации TypeScript.

Конфигурация `browser` очищает `dist` через `output.clean: true`. Конфигурация `esm`
зависит от `browser` и выполняется после неё, сохраняя оба бандла в одном каталоге.

Публикация после настройки registry и авторизации: `pnpm lerna:version`,
затем `pnpm lerna:publish`: команда собирает оба пакета и публикует пакеты,
на которые созданы Git-теги.

## NPM scripts

- `start:https` — локальный HTTPS playground на Rspack (порт `3001`).
- `build` — локальный браузерный бандл в `dist/gigaid-sdk.js`, **не** npm-сборка.
- `clean:dist` — удалить артефакты npm SDK.
- `build:packages:esm` / `build:packages:cjs` — TypeScript-сборки SDK.
- `build:ts` — обе TypeScript-сборки SDK.
- `build:package` — полная npm-сборка SDK.
- `build:runtime` — браузерная и ESM-сборки runtime с декларациями TypeScript.
- `build:runtime:bundle` — только бандлы и декларации runtime; требует уже собранный SDK.
- `build:packages` — полная сборка SDK и runtime.
- `pack:check` / `pack:runtime:check` — собрать и посмотреть состав соответствующего npm-пакета.
- `lerna:list` / `lerna:version` / `lerna:publish` — пакеты, версии, публикация.
- `deps` / `reinstall` — установка / переустановка зависимостей.
- `tsc` — сборка зависимых TypeScript-проектов и проверка исходников и конфигов через `tsc -b`.
- `eslint:fix` — исправление ESLint в исходниках всех пакетов.
- `test:unit` / `test:unit:local` — тесты авторизации: однократный запуск / watch-режим.
