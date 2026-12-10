import path from 'path';

import type { Configuration } from '@rspack/core';

const config: Configuration = {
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
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx'],
  },
  module: {
    rules: [
      {
        test: /\.[jt]sx?$/,
        exclude: /node_modules/,
        use: {
          loader: 'builtin:swc-loader',
          options: {
            jsc: {
              parser: { syntax: 'typescript', tsx: true },
              transform: { react: { runtime: 'automatic' } },
            },
            env: { targets: '> 0.25%, not dead, node 16' },
          },
        },
      },
    ],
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
    static: {
      directory: path.resolve(__dirname, 'playground'),
    },
  },
};

module.exports = config;
