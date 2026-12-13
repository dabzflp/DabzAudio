import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = path.join(repoRoot, "landing-page");
const outputDir = path.join(repoRoot, "dist");

if (!outputDir.startsWith(`${repoRoot}${path.sep}`)) {
  throw new Error("Build output must stay inside the repository.");
}

await rm(outputDir, { recursive: true, force: true });
await cp(sourceDir, outputDir, {
  recursive: true,
  filter(sourcePath) {
    const relativePath = path.relative(sourceDir, sourcePath);
    return !relativePath.split(path.sep).includes("node_modules")
      && !sourcePath.endsWith(".map")
      && path.basename(sourcePath) !== ".DS_Store";
  }
});

async function stripComments(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await stripComments(filePath);
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      const source = await readFile(filePath, "utf8");
      const { code } = await transform(source, {
        loader: "js",
        minifyWhitespace: true,
        legalComments: "inline",
        sourcefile: filePath
      });
      await writeFile(filePath, code);
    } else if (entry.isFile() && entry.name.endsWith(".css")) {
      const source = await readFile(filePath, "utf8");
      const { code } = await transform(source, {
        loader: "css",
        minifyWhitespace: true,
        legalComments: "inline",
        sourcefile: filePath
      });
      await writeFile(filePath, code);
    } else if (entry.isFile() && entry.name.endsWith(".html")) {
      const source = await readFile(filePath, "utf8");
      await writeFile(filePath, source.replace(/<!--[\s\S]*?-->/g, ""));
    }
  }
}

await stripComments(outputDir);
console.log("Built comment-stripped frontend in dist/.");
