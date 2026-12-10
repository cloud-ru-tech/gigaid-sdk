import type { Configuration } from '@rspack/core';

export const sharedConfig: Configuration = {
  target: 'web',
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx'],
    extensionAlias: { '.js': ['.js', '.ts', '.tsx'] },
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
      {
        test: /\.(otf|ttf|woff2?)$/i,
        type: 'asset/inline',
      },
      {
        test: /\.css$/i,
        type: 'css/auto',
        parser: { namedExports: false, exportType: 'style' },
        generator: { esModule: false },
      },
    ],
  },
};
