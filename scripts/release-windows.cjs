const { execFileSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const manifest = "apps/desktop/package.json";
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function git(...args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"]
  }).trim();
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index++) {
    if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1;
  }
  return 0;
}

function release() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const versions = args.filter((arg) => arg !== "--dry-run");
  const bump = versions[0] ?? "patch";
  const kinds = ["major", "minor", "patch"];
  if (versions.length > 1 || (!kinds.includes(bump) && !semver.test(bump))) {
    throw new Error("Uso: node scripts/release-windows.cjs [patch|minor|major|X.Y.Z] [--dry-run]");
  }

  const filename = path.join(root, manifest);
  const original = readFileSync(filename, "utf8");
  const current = JSON.parse(original).version;
  if (!semver.test(current)) throw new Error(`Versão atual inválida: ${current}`);
  const parts = current.split(".").map(BigInt);
  const index = kinds.indexOf(bump);
  const next = index === -1
    ? bump
    : parts.map((part, position) => position < index ? part : position === index ? part + 1n : 0n).join(".");
  const nextParts = next.split(".").map(BigInt);
  if (compareVersions(nextParts, parts) <= 0) {
    throw new Error(`A versão precisa ser maior que ${current}.`);
  }

  const branch = git("branch", "--show-current");
  if (!branch) throw new Error("Selecione uma branch antes de publicar.");
  const tag = `v${next}`;
  const branchRef = `refs/heads/${branch}`;
  const tagRef = `refs/tags/${tag}`;
  console.log(`AIGA ${current} → ${next} | origin/${branch} | ${tag}`);
  if (dryRun) return;

  if (git("status", "--porcelain")) {
    throw new Error("Faça commit das alterações que deseja publicar antes de executar o release.");
  }
  git("cat-file", "-e", "HEAD:.github/workflows/windows-release.yml");
  if (git("tag", "--list", tag)) throw new Error(`A tag local ${tag} já existe.`);
  const refs = git("ls-remote", "--refs", "origin", branchRef, "refs/tags/v*");
  for (const line of refs.split("\n")) {
    const [commit, ref] = line.split(/\s+/);
    if (ref === branchRef) {
      try {
        git("merge-base", "--is-ancestor", commit, "HEAD");
      } catch {
        throw new Error(`Sincronize a branch com origin/${branch} antes de publicar.`);
      }
    }
    const remoteVersion = ref?.startsWith("refs/tags/v") ? ref.slice("refs/tags/v".length) : "";
    if (semver.test(remoteVersion) && compareVersions(nextParts, remoteVersion.split(".").map(BigInt)) <= 0) {
      throw new Error(`A versão deve ser maior que a tag remota v${remoteVersion}.`);
    }
  }

  const updated = original.replace(/^([ \t]*"version"\s*:\s*")[^"]+"/m, (_, prefix) => `${prefix}${next}"`);
  if (updated === original || JSON.parse(updated).version !== next) {
    throw new Error(`Não foi possível atualizar ${manifest}.`);
  }
  writeFileSync(filename, updated);
  git("commit", "-m", `chore(release): AIGA ${next}`, "--", manifest);
  git("tag", "-a", tag, "-m", `AIGA ${next}`);
  try {
    git("push", "--atomic", "--no-follow-tags", "origin", `HEAD:${branchRef}`, `${tagRef}:${tagRef}`);
  } catch {
    throw new Error(`Commit e tag estão locais. Após corrigir o erro, repita:\n` +
      `git push --atomic --no-follow-tags origin HEAD:${branchRef} ${tagRef}:${tagRef}`);
  }
  console.log(`Tag ${tag} enviada. Acompanhe o workflow Instalador Windows no GitHub Actions.`);
}

try {
  release();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
