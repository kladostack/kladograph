import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Wipes the throwaway database and writes the 59 fake accounts. With
// `securityRules`, also network ACLs and security groups.
export function seed({ securityRules = false } = {}): void {
  const uri = process.env.E2E_MEMGRAPH_URI;
  if (!uri) {
    throw new Error(
      "E2E_MEMGRAPH_URI is not set. Start a throwaway Memgraph and point it there, for example\n" +
        "  docker run -d --rm -p 7689:7687 --name memgraph-e2e memgraph/memgraph:3.13.2\n" +
        "  E2E_MEMGRAPH_URI=bolt://localhost:7689 npm run test:e2e\n" +
        "That database is wiped. See doc/developer-guide/testing/e2e-tests.md.",
    );
  }
  const backend = fileURLToPath(new URL("../../backend", import.meta.url));
  execFileSync("uv", ["run", "python", "scripts/seed_fake_db.py", "--uri", uri, "--wipe", ...(securityRules ? ["--security-rules"] : [])], {
    cwd: backend,
    stdio: "inherit",
  });
}
