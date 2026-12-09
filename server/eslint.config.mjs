import tsPlugin from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";
import prettierRecommended from "eslint-plugin-prettier/recommended";

export default [
  { ignores: ["dist/**", "eslint.config.mjs"] },
  ...tsPlugin.configs["flat/recommended"],
  prettierRecommended,
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        project: "tsconfig.json",
        tsconfigRootDir: import.meta.dirname,
        sourceType: "module",
      },
    },
    rules: {
      "@typescript-eslint/explicit-function-return-type": "off",
      "@typescript-eslint/explicit-module-boundary-types": "off",
      "@typescript-eslint/no-explicit-any": "off",
      // Was a warning under the typescript-eslint 5 preset; keep it one.
      "@typescript-eslint/no-unused-vars": "warn",
    },
  },
];
