import { readFileSync } from "fs";
import { join } from "path";

/**
 * The version of the server, read from its package.json. That file is the
 * single place the version is recorded; a release tag has to match it.
 *
 * The compiled file lives in dist/utils and the source in src/utils, so the
 * package.json is two directories up in both cases.
 */
export function packageVersion(): string {
  const manifest = join(__dirname, "..", "..", "package.json");
  return JSON.parse(readFileSync(manifest, "utf8")).version;
}
