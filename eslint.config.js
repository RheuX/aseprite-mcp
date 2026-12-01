import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["node_modules/", "output/", "output_tmp/"] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: globals.node,
    },
    rules: {
      // Destructuring a field away to omit it from a result is intentional.
      "no-unused-vars": ["error", { ignoreRestSiblings: true }],
    },
  },
];
