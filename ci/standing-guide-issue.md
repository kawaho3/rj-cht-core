# Standing Engineering & 4-Layer 100% Production Verification Guide

All pull requests targeting `main` must pass the `rj-cht-core Verification Gate` and comply with:
1. `docs/engineering/verification.md` (4-layer 100% production checklist)
2. `docs/engineering/incidents.md` (no volatile in-memory adapters, no spoofable headers, no FNV-1a/MD5)
3. `AGENTS.md` and `CONTRIBUTING.md` (`Part of #<tracker>` only — never `Closes #` / `Fixes #` on `#1`, `#20`, `#21`, `#28`)
