// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*"],
  },
  {
    // App en français : les apostrophes littérales dans le texte JSX (l'app,
    // d'origine…) sont valables et lisibles — inutile de les échapper en &apos;.
    rules: {
      "react/no-unescaped-entities": "off",
    },
  },
  {
    // Tests Jest (npm test) : globales de Jest et de Node.
    files: ["__tests__/**", "jest.setup.js"],
    languageOptions: {
      globals: {
        jest: "readonly",
        describe: "readonly",
        it: "readonly",
        test: "readonly",
        expect: "readonly",
        beforeEach: "readonly",
        afterEach: "readonly",
        beforeAll: "readonly",
        afterAll: "readonly",
        require: "readonly",
      },
    },
  },
  {
    // Scripts de build exécutés par Node (ex. génération d'icône) : ils
    // utilisent les globales Node, absentes de l'environnement React Native.
    files: ["scripts/**"],
    languageOptions: {
      globals: {
        require: "readonly",
        module: "readonly",
        exports: "writable",
        process: "readonly",
        console: "readonly",
        Buffer: "readonly",
        __dirname: "readonly",
        __filename: "readonly",
      },
    },
  },
]);
