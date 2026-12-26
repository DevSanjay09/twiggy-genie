import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const nextConfigRequire = createRequire(require.resolve("eslint-config-next/package.json"));
const tsParser = nextConfigRequire("@typescript-eslint/parser");
const tsPlugin = nextConfigRequire("@typescript-eslint/eslint-plugin");
const reactHooks = nextConfigRequire("eslint-plugin-react-hooks");

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "1797832421911-twiggy_genie_v1/**",
      "src/db/migrations/**",
    ],
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      "@typescript-eslint": tsPlugin,
      "react-hooks": reactHooks,
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
];

export default eslintConfig;
