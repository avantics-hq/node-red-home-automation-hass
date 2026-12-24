// Lint for the card's TypeScript. The block for the pure modules is the
// dependency-direction check: domain and formatting code may not import the
// card or the Home Assistant adapter types' runtime, nor touch the DOM.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

const PURE = ["frontend/src/view.ts", "frontend/src/format.ts", "frontend/src/dial.ts"];

export default tseslint.config(
  { ignores: ["custom_components/**", ".venv/**", "node_modules/**"] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
    },
  },
  {
    files: PURE,
    rules: {
      "no-restricted-imports": ["error", { patterns: [
        { group: ["./card*", "./index*", "./styles*", "./icons*"], message: "Pure modules must not depend on presentation." },
      ] }],
      "no-restricted-globals": ["error", "document", "window", "customElements", "HTMLElement", "navigator"],
    },
  },
  {
    // node:test's describe/it return promises the runner awaits; page queries in
    // the browser checks fail the test loudly if an element is missing.
    files: ["frontend/test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-floating-promises": ["error", {
        allowForKnownSafeCalls: [{ from: "package", package: "node:test", name: ["describe", "it", "before", "after"] }],
      }],
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
  { files: ["eslint.config.js"], ...tseslint.configs.disableTypeChecked },
);
