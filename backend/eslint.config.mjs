import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import globals from "globals";

// Flat config, required since ESLint 9. Replaces the old .eslintrc.json, which ESLint 10
// no longer reads at all — `npm run lint` was failing outright before this.
export default [
  { ignores: ["node_modules/**", "coverage/**", "public/**"] },

  js.configs.recommended,

  {
    files: ["**/*.js", "**/*.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.node, ...globals.es2021 },
    },
    rules: {
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-console": "off",
    },
  },

  {
    files: ["tests/**/*.js"],
    languageOptions: { globals: { ...globals.node, ...globals.jest } },
  },

  prettier,
];
