# voiceover-testing skill

A portable [Agent Skill](https://agentskills.io) that teaches coding agents to run screen-reader tests with real macOS VoiceOver through a remote `voiceover-mcp-server`.

It doesn't depend on the MCP server repository. It has no hostnames, paths or credentials. You configure the MCP connection separately.

## Install

Download `voiceover-testing-skill-<version>.zip` from the GitHub release, or copy this directory.

| Agent | User-wide | Per project |
|---|---|---|
| Claude Code | `~/.claude/skills/voiceover-testing/` | `.claude/skills/voiceover-testing/` |
| Codex | `~/.codex/skills/voiceover-testing/` | `.codex/skills/voiceover-testing/` |
| Other Agent Skills–compatible agents | the agent's skills directory | |

```bash
# From a release ZIP
mkdir -p ~/.claude/skills && unzip voiceover-testing-skill-0.1.0.zip -d ~/.claude/skills/

# From Git, without cloning the whole repo
git clone --depth 1 --filter=blob:none --sparse https://github.com/<org>/voiceover-testing-platform.git /tmp/vo
git -C /tmp/vo sparse-checkout set skills/voiceover-testing
cp -R /tmp/vo/skills/voiceover-testing ~/.claude/skills/
```

## Connect the MCP server (separately)

See [references/mcp-tools.md](references/mcp-tools.md#connecting). Keep the token in an environment variable or secret manager.

## Verify

Ask your agent: *"Use the voiceover-testing skill to run a health check."* It should call `voiceover_health_check` and summarise the worker's readiness.
