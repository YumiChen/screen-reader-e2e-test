# GitHub Actions

- `voiceover-remote.yml`: any runner → remote MCP worker (recommended).
- `voiceover-self-hosted.yml`: self-hosted macOS runner that is itself a VoiceOver worker.

Both are deterministic: pass/fail comes from the Gherkin runner's string assertions, and the job exits non-zero only when a mandatory scenario fails or the suite can't run. No LLM is involved. Copy into `.github/workflows/` of the app repo. Setup: [docs/cloud-deployment.md](../../docs/cloud-deployment.md).
