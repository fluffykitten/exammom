import { execSync } from "node:child_process";

const run = (cmd, env = process.env) => {
  execSync(cmd, { stdio: "inherit", env });
};

const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
const cfBin =
  process.platform === "win32" ? ".\\node_modules\\.bin\\cf.cmd" : "cf";

console.log("=== Building Next.js static export ===");
run(`${npmBin} run build`);

for (const target of ["workersdev", "dfw"]) {
  console.log(`\n=== Deploying target: ${target} ===`);
  const env = { ...process.env, CF_TARGET: target };
  run("node scripts/cf-build.mjs", env);
  run(`${cfBin} deploy --prebuilt`, env);
}
