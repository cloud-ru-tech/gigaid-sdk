import '../styles/fonts.css';

import type { ReactElement } from 'react';

import { Button } from '@cloud-ru/ds-button';

import type { GigaIdButtonProps, GigaIdLocale } from '../types/index.js';
import { GigaIdThemeProvider } from './GigaIdThemeProvider.js';

const labels: Record<GigaIdLocale, string> = {
  ru: 'Войти с GigaID',
  en: 'Sign in with GigaID',
};

/** Login button shared by npm SDK and browser runtime. */
export function GigaIdButton({ locale = 'ru', theme = 'light', onClick }: GigaIdButtonProps): ReactElement {
  return (
    <GigaIdThemeProvider theme={theme}>
      <Button view='filled' label={labels[locale]} appearance='primary' size='l' onClick={onClick} />
    </GigaIdThemeProvider>
  );
}
