# @cloud-ru/gigaid-sdk

React-компоненты для интеграции GigaID в приложения со своей сборкой.

## Установка и использование

React 18 устанавливается в приложении потребителя и используется как peer dependency.

```bash
npm install @cloud-ru/gigaid-sdk react@^18.2.0 react-dom@^18.2.0
```

```tsx
import { GigaIdButton } from '@cloud-ru/gigaid-sdk';

export function Login() {
  return <GigaIdButton locale='ru' theme='light' />;
}
```

`locale` принимает `ru` (по умолчанию) или `en`, `theme` — `light` (по умолчанию)
или `dark`. Типы `GigaIdButtonProps`, `GigaIdLocale` и `GigaIdTheme` экспортируются
из `@cloud-ru/gigaid-sdk`.

Кнопка пока отвечает за внешний вид и сама не запускает авторизацию. Она использует
Snack v2 (`@cloud-ru/ds-button`) и штатную тему GigaID из `@cloud-ru/ds-theme` /
`@cloud-ru/ds-figma-variables`. Тема применяется к обёртке кнопки; настраивать
провайдер в приложении потребителя не нужно. Шрифт SB Sans Interface подключается
вместе с компонентом.

## Стили в приложении потребителя

Сборка npm SDK через TypeScript сохраняет импорты CSS. Поэтому сборщик приложения
должен обрабатывать:

- обычные `.css` с токенами темы и `@font-face`;
- CSS Modules (`*.module.css`) из зависимостей, включая `node_modules`;
- файлы шрифтов (`.otf`, `.ttf`, `.woff`, `.woff2`), на которые ссылается CSS.

CSS Modules должны поддерживать импорт объекта классов по умолчанию. Нельзя
исключать стили SDK и Snack v2 из обработки только потому, что они в `node_modules`.
В текущем наборе зависимостей импортируются готовые `.css`: Sass и `sass-loader`
для этой кнопки не требуются.

### Пример для Rspack 2

Встроенная обработка Rspack различает обычный CSS и CSS Modules, а `exportType: 'style'`
включает CSS в JavaScript и добавляет его в `<style>` при выполнении:

```ts
module.exports = {
  module: {
    rules: [
      {
        test: /\.css$/i,
        type: 'css/auto',
        parser: { namedExports: false, exportType: 'style' },
        generator: { esModule: false },
      },
      {
        test: /\.(otf|ttf|woff2?)$/i,
        type: 'asset/inline',
      },
    ],
  },
};
```

Это правила для стилей и шрифтов; их нужно добавить в существующий конфиг приложения.
`namedExports: false` и `esModule: false` обеспечивают совместимость импорта объекта
классов с ESM- и CommonJS-сборками компонентов Snack v2.

### Альтернатива через css-loader / style-loader

```bash
npm install --save-dev css-loader style-loader
```

Вместо правила `css/auto` можно использовать следующее. Правило для шрифтов остаётся
таким же, как выше:

```ts
{
  test: /\.css$/i,
  type: 'javascript/auto',
  use: [
    'style-loader',
    { loader: 'css-loader', options: { modules: { auto: true, namedExport: false } } },
  ],
}
```

Один CSS-файл должен обрабатываться одним из этих вариантов. `javascript/auto`
отключает для данного правила встроенную CSS-обработку Rspack.
Подробнее: [CSS в Rspack](https://rspack.rs/guide/languages/css).

## Подключение без настройки стилей

Для подключения через обычный `<script>` или готовый ES-модуль используйте
[`@cloud-ru/gigaid-runtime`](../gigaid-runtime/README.md). Его бандлы уже включают
React, стили, токены темы и шрифт; настройка CSS Modules у потребителя не нужна.
