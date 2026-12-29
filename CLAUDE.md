@AGENTS.md

For Mind Code Windows x64, use the [deploy-windows skill](.agents/skills/deploy-windows/SKILL.md) and follow [the build, version and update instructions](AGENTS.md#mind-code-windows-builds-and-updates). Use `main` for development. Every push to `prod` publishes a stable installer. For a build only, run `vp run dist:desktop:win:x64 --build-version X.Y.Z` locally or leave **Publish** unchecked in **Mind Code Update**. Production pushes calculate the next version automatically.
