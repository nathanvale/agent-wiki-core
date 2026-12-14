---
"agent-wiki-core": patch
---

Support Bun isolated linker package-root symlinks inside `node_modules/` in `readInstalledPackageTextOptional` and `installFindings` (`agent-wiki-core/consumer-guard`), verifying package-root symlink containment strictly inside `<realRoot>/node_modules/` and checking both hoisted nested kernels and isolated sibling `agent-cli-kernel` pins.
