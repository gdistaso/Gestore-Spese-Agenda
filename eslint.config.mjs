import firebaseRulesPlugin from "@firebase/eslint-plugin-security-rules";

export default [
  {
    ignores: [
      "dist/**/*",
      "node_modules/**/*",
      "reports-chart.bundle.js",
      "app-modules.bundle.js",
      "firebase-sync.bundle.js",
      "spese.html",
    ],
  },
  firebaseRulesPlugin.configs["flat/recommended"],
];
