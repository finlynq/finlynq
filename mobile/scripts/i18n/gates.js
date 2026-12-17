// Runs the localization gates' checks in plain node and prints JSON for
// src/__tests__/i18nGates.test.ts. In jest they would load the TypeScript
// compiler through jest's transformer, which takes minutes; here it takes seconds.
const path = require("path");
const { checkAll } = require("./check.js");
const { scanFile, allFiles } = require("./literal-text.js");
const { countAll } = require("./physical-styles.js");

const root = path.join(__dirname, "..", "..");
const literals = allFiles(path.join(root, "src")).flatMap((f) =>
  scanFile(f).map((x) => `${path.relative(root, x.file).replace(/\\/g, "/")}:${x.line} ${x.text}`),
);
process.stdout.write(
  JSON.stringify({
    catalogErrors: checkAll().filter((p) => p.severity === "error"),
    literals,
    physical: countAll(),
  }),
);
