import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/postcss";
import { build, transform } from "esbuild";
import postcss from "postcss";

const project = fileURLToPath(new URL(".", import.meta.url));
const root = path.resolve(project, "../..");
const output = path.join(project, "dist");
const assets = path.join(output, "assets");
const stylesheet = path.join(project, "ui/styles.css");
await mkdir(assets, { recursive: true });

const css = await postcss([tailwind({ base: project })]).process(
  await readFile(stylesheet, "utf8"),
  { from: stylesheet },
);
const { code } = await transform(css.css, { loader: "css", minify: true });
await Promise.all([
  writeFile(path.join(assets, "admin.css"), code),
  copyFile(
    path.join(project, "ui/index.html"),
    path.join(output, "index.html"),
  ),
  copyFile(
    path.join(root, "brand/fuelshift-logo-dark.svg"),
    path.join(assets, "logo.svg"),
  ),
  copyFile(
    path.join(root, "brand/fuelshift-icon-dark.svg"),
    path.join(assets, "icon.svg"),
  ),
  copyFile(
    path.join(root, "src/app/fonts/overpass-latin-wght-400-800.woff2"),
    path.join(assets, "overpass.woff2"),
  ),
  copyFile(
    path.join(root, "src/app/fonts/OFL.txt"),
    path.join(assets, "OFL.txt"),
  ),
  build({
    entryPoints: [path.join(project, "ui/app.tsx")],
    outfile: path.join(assets, "app.js"),
    platform: "browser",
    format: "esm",
    target: "es2022",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    bundle: true,
    minify: true,
    legalComments: "inline",
  }),
]);
