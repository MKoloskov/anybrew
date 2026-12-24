// ESLint for the whole repository (task F12): typescript-eslint recommended everywhere,
// the React hooks rules and react-refresh for web/src. No formatting rules.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'server/drizzle/**',
      'playwright-report/**',
      'test-results/**',
      'server/data/**',
      'e2e/screenshots/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['server/**/*.ts', 'e2e/**/*.ts', '*.ts', '*.js'],
    languageOptions: { globals: globals.node },
  },
  {
    // `_name` marks a part that is dropped on purpose: a destructuring that removes a property, an unused callback argument.
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // The browser tests, the server tests and the Chronica importer handle loose JSON and call tRPC procedures by name; `any` is the simplest honest type there.
    files: ['e2e/**/*.ts', 'server/test/**/*.ts', 'server/src/import/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    // Plain scripts the web app loads as they are (web/public/theme.js).
    files: ['web/public/**/*.js'],
    languageOptions: { globals: globals.browser, sourceType: 'script' },
  },
  {
    files: ['web/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'react-refresh/only-export-components': ['error', { allowConstantExport: true }],
    },
  },
  {
    // These files keep small helpers or constants beside their components on purpose; moving them is a refactoring, not a lint fix.
    files: [
      'web/src/components/AudiencePicker.tsx',
      'web/src/components/CharacterList.tsx',
      'web/src/components/ClassFills.tsx',
      'web/src/components/EntityEditor.tsx',
      'web/src/components/Inventory.tsx',
      'web/src/components/InventoryColumns.tsx',
      'web/src/components/Lists.tsx',
      'web/src/components/Mentions.tsx',
      'web/src/components/SecretBlocks.tsx',
      'web/src/components/SeveralInput.tsx',
      'web/src/components/SheetViews.tsx',
      'web/src/components/SidePanel.tsx',
      'web/src/components/SpellTable.tsx',
      'web/src/components/SpellsKnown.tsx',
      'web/src/components/StoryBeats.tsx',
      'web/src/components/StorySessions.tsx',
      'web/src/components/TalentGraph.tsx',
      'web/src/components/TalentTree.tsx',
      'web/src/components/Visibility.tsx',
      'web/src/lang.tsx',
    ],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
);
