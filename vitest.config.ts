import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Each file belongs to one suite. `test:all` is their union; ordinary edits use the
// focused contract suite, while numerical/refactor closeouts also run the references.
const scientific = [
  "**/__golden__/*.test.ts", "**/outcomeLearners.test.ts", "**/outcomeLearnerCorrectness.test.ts",
  "**/replicate*.test.ts", "**/analysis/literature.test.ts", "**/dependenceExamples.test.ts",
  "**/imposedEffectHeterogeneous.test.ts", "**/results/literature.test.tsx", "**/results/support-rhc.test.ts"
];
const compatibility = [
  "**/exampleFixedPoint.test.ts", "**/compatibility/migrate*.test.ts", "**/resolution/lowerResolvedDgp.test.ts",
  "**/persistence/shortLink.check.test.ts"
];
const suite = process.env.NUDAGITTY_TEST_SUITE ?? "fast";
if (!["fast", "scientific", "compatibility", "all"].includes(suite)) throw new Error(`Unknown test suite: ${suite}`);

export default defineConfig({
  resolve: { alias: { "@nudagitty/core": resolve(__dirname, "packages/core/src/index.ts") } },
  test: {
    environment: "node",
    include: suite === "scientific" ? scientific : suite === "compatibility" ? compatibility
      : ["packages/**/*.test.ts", "packages/**/*.test.tsx", "apps/**/*.test.ts", "apps/**/*.test.tsx"],
    exclude: suite === "fast" ? [...scientific, ...compatibility, "**/node_modules/**"] : ["**/node_modules/**"],
    passWithNoTests: false,
    maxWorkers: 2,
    testTimeout: suite === "all" || suite === "scientific" ? 60_000 : 30_000
  }
});
