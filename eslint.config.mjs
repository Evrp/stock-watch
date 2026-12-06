import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/.vercel/**", "**/coverage/**"] },
  js.configs.recommended,
  {
    files: ["apps/api/src/**/*.{controller,service}.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: ["mongoose", "mongodb"],
          patterns: ["mongoose/*", "mongodb/*"],
        },
      ],
    },
  },
  tseslint.configs.recommended,
  {
    files: ["**/*.{js,mjs,ts,tsx}"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["api/**/*.js"],
    languageOptions: { sourceType: "commonjs" },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
);
