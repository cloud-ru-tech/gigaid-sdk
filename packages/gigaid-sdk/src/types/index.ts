export {
  type GigaIDAuthCacheLocation,
  type GigaIDAuthChangeEvent,
  GigaIDAuthChangeReason,
  type GigaIDAuthOptions,
  type GigaIDTokens,
} from './auth.js';

export type GigaIdLocale = 'ru' | 'en';
export type GigaIdTheme = 'light' | 'dark';

export type GigaIdButtonProps = {
  /** Called when the button is clicked; connect auth.login() here to start authorization. */
  onClick?: () => void;
  /** Button language. Default: ru. */
  locale?: GigaIdLocale;
  /** GigaID brand theme. Default: light. */
  theme?: GigaIdTheme;
};
