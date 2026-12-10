# @cloud-ru/gigaid-runtime

Готовый браузерный runtime GigaID, не требующий React или сборки у партнёра при
подключении через обычный `<script>`. Тот же публичный API доступен через
именованные импорты из npm-пакета и через ESM-файл в браузере.

## Подключение через npm (ESM)

```bash
npm install @cloud-ru/gigaid-runtime
```

```ts
import * as GigaIdRuntime from '@cloud-ru/gigaid-runtime';
```

## Через jsDelivr — обычный script

```html
<script src="https://cdn.jsdelivr.net/npm/@cloud-ru/gigaid-runtime@VERSION/dist/gigaid-runtime.js"></script>
```

## Через jsDelivr — ES-модуль, без window

```html
<script type="module">
  import * as GigaIdRuntime from 'https://cdn.jsdelivr.net/npm/@cloud-ru/gigaid-runtime@VERSION/dist/gigaid-runtime.mjs';
</script>
```

`VERSION` необходимо заменить на опубликованную версию. Для CDN оба файла
самодостаточны: зависимости сборщик включает внутрь бандлов.
