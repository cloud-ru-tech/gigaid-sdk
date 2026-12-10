import path from 'path';

import type { Configuration } from '@rspack/core';

import { sharedConfig } from '../../rspack.shared';

const runtimeConfig: Configuration = {
  ...sharedConfig,
  mode: 'production',
  entry: path.resolve(__dirname, 'src/index.ts'),
};

const configs: Configuration[] = [
  {
    ...runtimeConfig,
    name: 'browser',
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: 'gigaid-runtime.js',
      clean: true,
      library: {
        name: 'GigaIdRuntime',
        type: 'window',
      },
    },
  },
  {
    ...runtimeConfig,
    name: 'esm',
    dependencies: ['browser'],
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: 'gigaid-runtime.mjs',
      module: true,
      library: {
        type: 'module',
      },
    },
  },
];

module.exports = configs;
