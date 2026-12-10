import '@cloud-ru/ds-figma-variables/build/css/tokens.css';

import type { ReactElement, ReactNode } from 'react';

import { BRAND, DENSITY, PLATFORM, RootThemeProvider } from '@cloud-ru/ds-theme';

import type { GigaIdTheme } from '../types/index.js';

type GigaIdThemeProviderProps = {
  theme: GigaIdTheme;
  children: ReactNode;
};

export function GigaIdThemeProvider({ theme, children }: GigaIdThemeProviderProps): ReactElement {
  return (
    <div data-brand='GigaId'>
      <RootThemeProvider
        value={{
          brand: BRAND.GigaId,
          colorScheme: theme,
          density: DENSITY.Comfort,
          platform: PLATFORM.WebDesktop,
          acrylic: false,
        }}
      >
        {children}
      </RootThemeProvider>
    </div>
  );
}
