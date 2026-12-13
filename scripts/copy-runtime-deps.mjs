// Next traces web routes only. Trace the separate database entry points with
// the same NFT version as the pinned Next build, preserving pnpm symlinks.
import { copyFileSync, globSync, lstatSync, mkdirSync, readlinkSync, realpathSync, symlinkSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import nft from "next/dist/compiled/@vercel/nft/index.js";

// The CLI loads its engines from the real package path in pnpm's store.
const prisma = relative(process.cwd(), realpathSync("node_modules/prisma"));
const { fileList } = await nft.nodeFileTrace([
  "scripts/migrate-deploy.mjs",
  "scripts/init-admin-owner.mjs",
  join(prisma, "build/index.js"),
  join(prisma, "config.js"),
]);
fileList.add("node_modules/prisma");
fileList.add(join(prisma, "package.json"));
fileList.add(join(prisma, "build/prisma_schema_build_bg.wasm"));
const engines = globSync("node_modules/.pnpm/@prisma+engines@*/node_modules/@prisma/engines/schema-engine-*");
if (!engines.length) throw new Error("Missing local Prisma schema engine");
for (const engine of engines) fileList.add(engine);

mkdirSync("runtime");
for (const file of fileList) {
  if (!file.startsWith("node_modules/")) continue;
  const target = join("runtime", file);
  mkdirSync(dirname(target), { recursive: true });
  if (lstatSync(file).isSymbolicLink()) {
    symlinkSync(readlinkSync(file), target);
  } else {
    copyFileSync(file, target);
  }
}
