import { describe, expect, it } from "vite-plus/test";

import { detectDeliveryEnvironments } from "./deliveryDetection.ts";

const file = (name: string, on: string) => ({ name, contents: `name: x\non:\n${on}\njobs: {}\n` });
const push = (branch: string) => `  push:\n    branches: [${branch}]\n  workflow_dispatch:`;

describe("detectDeliveryEnvironments", () => {
  it("matches each environment by branch, ignoring tests, tags and patterns", () => {
    expect(
      detectDeliveryEnvironments([
        file("ci.yml", push("develop")),
        file("deploy-dev.yml", `${push("develop")}\n  pull_request:\n    branches: [develop]`),
        file("deploy.yml", "  push:\n    branches:\n      - prod"),
        file("release-app.yml", "  push:\n    tags: ['app-v*']"),
        file("deploy-review.yml", push("'prod/*'")),
        { name: "deploy-broken.yml", contents: "on: [" },
      ]),
    ).toEqual({
      homologation: { branch: "develop", workflow: "deploy-dev.yml" },
      production: { branch: "prod", workflow: "deploy.yml" },
    });
  });

  it("falls back to the file name, and leaves an ambiguous environment empty", () => {
    expect(
      detectDeliveryEnvironments([
        file("deploy-shop-prod.yml", push("v2")),
        file("deploy-a.yml", push("dev")),
        file("deploy-b.yml", push("dev")),
      ]),
    ).toEqual({ production: { branch: "v2", workflow: "deploy-shop-prod.yml" } });
  });
});
