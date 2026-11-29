#!/usr/bin/env bash
# Register the remote VoiceOver MCP server with Claude Code (user scope).
# Token comes from your environment/secret store; it is stored in Claude Code's config, not in the skill.
: "${VOICEOVER_MCP_URL:?set VOICEOVER_MCP_URL, e.g. https://voiceover.example.com/mcp}"
: "${VOICEOVER_MCP_TOKEN:?set VOICEOVER_MCP_TOKEN}"
claude mcp add --scope user --transport http voiceover "$VOICEOVER_MCP_URL" \
  --header "Authorization: Bearer $VOICEOVER_MCP_TOKEN"
claude mcp list
