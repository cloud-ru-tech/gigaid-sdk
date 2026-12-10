const { cpSync } = require('node:fs');
const path = require('node:path');

const format = process.argv[2];

if (format !== 'esm' && format !== 'cjs') {
  throw new Error('Expected output format: esm or cjs');
}

const packageDir = path.resolve(__dirname, '../packages/gigaid-sdk');

cpSync(path.join(packageDir, 'src/styles'), path.join(packageDir, 'dist', format, 'styles'), {
  recursive: true,
});
