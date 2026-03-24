import { build } from "bun";

const result = await build({
  entrypoints: ["./src/index.ts"],
  outdir: "dist",
  target: "bun",
  format: "esm",
  minify: {
    whitespace: true,
    identifiers: true,
    syntax: true,
  },
  sourcemap: true,
  drop: ["console"],
});

if (!result.success) {
  console.error("Build failed:");
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

console.log("Built successfully:");
for (const output of result.outputs) {
  console.log(`- ${output.path} (${output.size} bytes)`);
}
