import { readFileSync } from "fs";
import { join } from "path";
import { packageVersion } from "./version";

const versionOf = (...path: string[]) =>
  JSON.parse(readFileSync(join(__dirname, ...path), "utf8")).version;

describe("packageVersion", () => {
  it("returns the server package version", () => {
    expect(packageVersion()).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
    expect(packageVersion()).toBe(versionOf("..", "..", "package.json"));
  });

  // A release tag is checked against all three manifests, so they must agree.
  it("matches the root and client package versions", () => {
    const root = join("..", "..", "..");
    expect(versionOf(root, "package.json")).toBe(packageVersion());
    expect(versionOf(root, "client", "package.json")).toBe(packageVersion());
  });
});
