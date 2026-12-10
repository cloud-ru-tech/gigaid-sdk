import path from 'path';

import type { Configuration } from '@rspack/core';

import { sharedConfig } from './rspack.shared';

const config: Configuration = {
  ...sharedConfig,
  mode: 'development',
  entry: path.resolve(__dirname, 'packages/gigaid-sdk/src/index.ts'),
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'gigaid-sdk.js',
    library: {
      name: 'GigaIdSdk',
      type: 'window',
    },
    clean: true,
  },
  watchOptions: {
    ignored: /[\\/](?:node_modules|\.git|dist)(?:[\\/]|$)/,
    poll: 1000,
  },
  lazyCompilation: false,
  devServer: {
    hot: true,
    server: {
      type: 'https',
      options: {
        cert: path.resolve(__dirname, '../cert.crt'),
        key: path.resolve(__dirname, '../cert.key'),
      },
    },
    static: [
      { directory: path.resolve(__dirname, 'playground') },
      { directory: path.resolve(__dirname, 'packages/gigaid-runtime/dist'), publicPath: '/runtime' },
    ],
  },
};

module.exports = config;
