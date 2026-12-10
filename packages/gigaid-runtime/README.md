# @cloud-ru/gigaid-runtime

Готовый браузерный runtime GigaID, не требующий React или сборки у партнёра при
подключении через обычный `<script>`. Тот же публичный API доступен через
именованные импорты из npm-пакета и через ESM-файл в браузере.

Класс `GigaIDAuthClient` доступен как именованный экспорт ESM и как
`window.GigaIdRuntime.GigaIDAuthClient` при подключении через обычный скрипт.
Настройки, обработка callback, обновление токенов и выход описаны в
[README пакета `@cloud-ru/gigaid-sdk`](../gigaid-sdk/README.md#вход-в-браузерном-приложении).

Для авторизации `authBaseUrl`, `redirectUri` и заданный `postLogoutRedirectUri`
должны быть абсолютными HTTPS URL без логина, пароля и `#`-фрагмента.
HTTP не поддерживается, включая `localhost`: локальная разработка также требует HTTPS.

Для восстановления после F5 и обмена входом между вкладками передайте
`cacheLocation: 'sessionstorage', syncTabs: true` и дождитесь `auth.init()` до
проверки токенов и запросов API. Те же `subscribe()`/`dispose()` и enum
`GigaIDAuthChangeReason` доступны через runtime. Требования к браузеру и ограничения
описаны в [разделе о нескольких вкладках](../gigaid-sdk/README.md#сохранение-сессии-и-несколько-вкладок).

## Подключение через npm (ESM)

```bash
npm install @cloud-ru/gigaid-runtime
```

```ts
import { GigaIDAuthClient, renderButton } from '@cloud-ru/gigaid-runtime';

const auth = new GigaIDAuthClient({
  authBaseUrl: 'https://id.example/auth/system/openid',
  clientId: 'partner-123',
  redirectUri: 'https://partner.example/auth/callback',
});

const result = await renderButton({
  container: '#gigaid-button',
  locale: 'ru',
  theme: 'light',
  onClick: () => auth.login().catch(console.error),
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
  const auth = new window.GigaIdRuntime.GigaIDAuthClient({
    authBaseUrl: 'https://id.example/auth/system/openid',
    clientId: 'partner-123',
    redirectUri: 'https://partner.example/auth/callback',
  });
  window.GigaIdRuntime.renderButton({
    container: '#gigaid-button',
    locale: 'ru',
    theme: 'light',
    onClick: () => auth.login().catch(console.error),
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

Метод создаёт или обновляет кнопку GigaID в указанном контейнере. Вход запускается
через переданный приложением `onClick`, например `() => auth.login().catch(console.error)`.
Без обработчика кнопка отображается, но не запускает вход. Повторный вызов для того
же элемента обновляет существующий React-корень, в том числе обработчик нажатия.

| Параметр    | Описание                                                                           |
| ----------- | ---------------------------------------------------------------------------------- |
| `container` | CSS-селектор или готовый `HTMLElement`                                             |
| `locale`    | `ru` (по умолчанию) или `en`                                                       |
| `theme`     | `light` (по умолчанию) или `dark`                                                  |
| `onClick`   | Обработчик нажатия; для входа вызовите `auth.login()` и обработайте отказ Promise |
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
`@cloud-ru/gigaid-runtime`, как и типы авторизации `GigaIDAuthOptions` и `GigaIDTokens`.
