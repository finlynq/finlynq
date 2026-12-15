/**
 * One Node major everywhere: `.nvmrc` is the source, and every other pin
 * follows it.
 *
 * Node 20 went end of life on 2026-04-30 while CI, the deploy workflows and
 * `@types/node` still said 20 and the Docker image already said 22: three
 * different answers to "which Node do we run". The workflows now read
 * `.nvmrc` through `node-version-file`; the Docker base images, the
 * `engines` floor and `@types/node` can't, so this gate keeps them in step.
 * Bumping Node = edit `.nvmrc`, then fix whatever this test names.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "fs";
import path from "path";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

const major = read(".nvmrc").trim();

describe("Node version pins", () => {
  it(".nvmrc names a single major version", () => {
    expect(major).toMatch(/^\d+$/);
  });

  it("every setup-node step reads .nvmrc instead of pinning a version", () => {
    const dir = path.join(root, ".github", "workflows");
    const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
    let steps = 0;
    for (const file of files) {
      const src = readFileSync(path.join(dir, file), "utf8");
      expect(src, `${file} pins node-version directly`).not.toMatch(/^\s*node-version:/m);
      const uses = src.match(/uses: actions\/setup-node@/g)?.length ?? 0;
      const reads = src.match(/node-version-file: '\.nvmrc'/g)?.length ?? 0;
      expect(reads, `${file}: every setup-node step needs node-version-file: '.nvmrc'`).toBe(uses);
      steps += uses;
    }
    expect(steps).toBeGreaterThan(0);
  });

  it("every Docker base image uses the same major", () => {
    const froms = read("Dockerfile").match(/^FROM node:[^\s]+/gm) ?? [];
    expect(froms.length).toBeGreaterThan(0);
    for (const from of froms) expect(from).toMatch(new RegExp(`^FROM node:${major}-`));
  });

  it("package.json engines floor and @types/node follow the same major", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.engines?.node).toBe(`>=${major}`);
    expect(pkg.devDependencies?.["@types/node"]).toBe(`^${major}`);
  });
});
