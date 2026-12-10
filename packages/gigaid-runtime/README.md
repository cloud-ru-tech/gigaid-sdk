# @cloud-ru/gigaid-runtime

Готовый браузерный runtime GigaID, не требующий React или сборки у партнёра при
подключении через обычный `<script>`. Тот же публичный API доступен через
именованные импорты из npm-пакета и через ESM-файл в браузере.

## Подключение через npm (ESM)

```bash
npm install @cloud-ru/gigaid-runtime
```

```ts
import { renderButton } from '@cloud-ru/gigaid-runtime';

const result = await renderButton({
  container: '#gigaid-button',
  locale: 'ru',
  theme: 'light',
});

if (!result.ok) {
  console.warn('GigaID button was not rendered:', result.error);
}
```

Runtime предназначен для браузера: при загрузке бандла его стили добавляются в DOM.
В приложении с SSR импортируйте его в клиентском обработчике или эффекте, например:

```ts
const { renderButton } = await import('@cloud-ru/gigaid-runtime');
await renderButton({ container: '#gigaid-button' });
```

## Через jsDelivr — обычный script

```html
<div id="gigaid-button"></div>
<script src="https://cdn.jsdelivr.net/npm/@cloud-ru/gigaid-runtime@VERSION/dist/gigaid-runtime.js"></script>
<script>
  window.GigaIdRuntime.renderButton({
    container: '#gigaid-button',
    locale: 'ru',
    theme: 'light',
  }).then(result => {
    if (!result.ok) {
      console.warn('GigaID button was not rendered:', result.error);
    }
  });
</script>
```

## Через jsDelivr — ES-модуль, без window

```html
<div id="gigaid-button"></div>
<script type="module">
  import { renderButton } from 'https://cdn.jsdelivr.net/npm/@cloud-ru/gigaid-runtime@VERSION/dist/gigaid-runtime.mjs';

  const result = await renderButton({ container: '#gigaid-button' });
  if (!result.ok) {
    console.warn('GigaID button was not rendered:', result.error);
  }
</script>
```

`VERSION` необходимо заменить на опубликованную версию. Для CDN оба файла
самодостаточны: React, стили, токены темы и шрифт включены внутрь бандлов.
Это относится и к ESM-импорту из npm: CSS Modules и Sass у потребителя настраивать не нужно.

## renderButton

Метод создаёт или обновляет визуальную кнопку GigaID в указанном контейнере.
Авторизацию кнопка пока не запускает. Повторный вызов для того же элемента
обновляет существующий React-корень.

| Параметр    | Описание                                                                           |
| ----------- | ---------------------------------------------------------------------------------- |
| `container` | CSS-селектор или готовый `HTMLElement`                                             |
| `locale`    | `ru` (по умолчанию) или `en`                                                       |
| `theme`     | `light` (по умолчанию) или `dark`                                                  |
| `timeoutMs` | Время ожидания селектора в мс, по умолчанию `5000`. `0` — только немедленный поиск |
| `signal`    | `AbortSignal` для отмены ожидания                                                  |

Для строкового селектора сначала выполняется немедленный поиск. Если элемента ещё
нет, runtime отслеживает изменения DOM через `MutationObserver`, в том числе
назначение `id` или `class` уже существующему элементу. При нахождении, таймауте или
отмене observer отключается, таймер и обработчик отмены удаляются.

Готовый `HTMLElement` используется сразу, даже если он ещё не вставлен в документ.
Для него `timeoutMs` не используется. Для селектора допустим конечный `timeoutMs`
от `0` до `2147483647`.

Возвращается `Promise<RenderButtonResult>`:

```ts
type RenderButtonResult = { ok: true; container: HTMLElement } | { ok: false; error: RenderButtonError };
```

`ok: true` означает, что контейнер найден и React получил запрос на рендер;
это не ожидание браузерной отрисовки. Ожидаемые ошибки возвращаются результатом,
без исключения и без отклонения Promise:

| `error`               | Причина                                                 |
| --------------------- | ------------------------------------------------------- |
| `container-not-found` | Контейнер не появился за отведённое время               |
| `invalid-container`   | Переданный или найденный узел не является `HTMLElement` |
| `invalid-selector`    | Некорректный CSS-селектор                               |
| `invalid-timeout`     | Некорректное время ожидания                             |
| `aborted`             | Ожидание отменено                                       |
| `dom-unavailable`     | Поиск по селектору вызван вне DOM-окружения             |

Например, при уходе со страницы можно отменить отложенное монтирование:

```ts
const controller = new AbortController();
const pending = renderButton({ container: '#lazy-container', signal: controller.signal });

// При уходе со страницы, пока контейнер ещё не появился:
controller.abort();
const result = await pending; // { ok: false, error: 'aborted' }
```

Отмена действует до запроса на рендер. Уже отрисованная кнопка при `abort()` не удаляется.
Типы `RenderButtonOptions`, `RenderButtonResult` и `RenderButtonError` доступны из
`@cloud-ru/gigaid-runtime`.
