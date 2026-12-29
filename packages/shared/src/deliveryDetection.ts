import type { DeliveryEnvironment } from "@t3tools/contracts/settings";
import { parse } from "yaml";

type Deploy = Pick<DeliveryEnvironment, "branch" | "workflow">;
const PRODUCTION = /(^|[^a-z])(prod|production|producao)([^a-z]|$)/iu;
const TESTING =
  /(^|[^a-z])(dev|develop|development|homolog|homologation|homologacao|staging)([^a-z]|$)/iu;

function pushBranches(contents: string): string[] {
  try {
    const branches: unknown = parse(contents)?.on?.push?.branches;
    return [branches]
      .flat()
      .filter((name): name is string => typeof name === "string" && !/[*?![\]+]/u.test(name));
  } catch {
    return [];
  }
}

/**
 * Reads which branch each GitHub Actions workflow deploys on push. The branch name decides the
 * environment, then the file name. Two candidates for one environment leave it for the person.
 */
export function detectDeliveryEnvironments(
  files: ReadonlyArray<{ readonly name: string; readonly contents: string }>,
): { readonly homologation?: Deploy; readonly production?: Deploy } {
  const deploys = files
    .filter(({ name, contents }) => /deploy|publish|release/iu.test(`${name}\n${contents}`))
    .flatMap(({ name, contents }) =>
      pushBranches(contents).map((branch) => ({ branch, workflow: name })),
    );
  const pick = (wanted: RegExp, other: RegExp) => {
    const byBranch = deploys.filter(({ branch }) => wanted.test(branch));
    const found =
      byBranch.length > 0
        ? byBranch
        : deploys.filter(({ branch, workflow }) => wanted.test(workflow) && !other.test(branch));
    const named = found.filter(({ workflow }) => /deploy/iu.test(workflow));
    const candidates = named.length > 0 ? named : found;
    return candidates.length === 1 ? candidates[0] : undefined;
  };
  const homologation = pick(TESTING, PRODUCTION);
  const production = pick(PRODUCTION, TESTING);
  return { ...(homologation && { homologation }), ...(production && { production }) };
}
