export type GigaIdLocale = 'ru' | 'en';
export type GigaIdTheme = 'light' | 'dark';

export type GigaIdButtonProps = {
  /** Button language. Default: ru. */
  locale?: GigaIdLocale;
  /** GigaID brand theme. Default: light. */
  theme?: GigaIdTheme;
};
