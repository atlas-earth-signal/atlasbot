/**
 * ------------------
 * ESLint設定（google/gts共有設定の拡張）
 * ------------------
 * ビルド成果物は対象外とする。日本語文面の全角空白は文字列・
 * 正規表現・テンプレート内では意図した表記なので許容する。
 * テストのdescribe/testはnode:testのランナーが完了を管理する
 * ため、浮動Promiseの検査から既知の安全な呼び出しとして除く。
 * ---------------------------------------------------------
 */
import gts from 'gts';

export default [
  {
    ignores: ['**/node_modules/**', '**/dist/**'],
  },
  ...gts,
  {
    files: ['**/*.ts'],
    rules: {
      // ------------------
      // 意図的例外: == null / != null は null と undefined の同時判定
      // ------------------
      eqeqeq: ['error', 'always', {null: 'ignore'}],
      // ------------------
      // 意図的例外: _接頭辞は「使わない引数・分割要素」の明示
      // ------------------
      '@typescript-eslint/no-unused-vars': [
        'error',
        {argsIgnorePattern: '^_', varsIgnorePattern: '^_'},
      ],
      'no-irregular-whitespace': [
        'error',
        {
          skipStrings: true,
          skipRegExps: true,
          skipTemplates: true,
          skipComments: true,
        },
      ],
    },
  },
  {
    files: ['**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          allowForKnownSafeCalls: [
            {
              from: 'package',
              name: ['describe', 'test', 'it'],
              package: 'node:test',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['eslint.config.js'],
    languageOptions: {sourceType: 'module'},
  },
];
