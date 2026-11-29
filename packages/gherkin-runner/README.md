# @voiceover-testing/gherkin-runner (`vo-gherkin`)

```bash
vo-gherkin steps                                   # supported phrases
vo-gherkin check features                          # find undefined steps (no Mac needed)
VOICEOVER_MCP_URL=… VOICEOVER_MCP_TOKEN=… vo-gherkin run features --config vo.config.json --out reports
vo-gherkin run features --driver local             # on a prepared Mac
```
Exit codes: 0 passed · 1 mandatory scenario failed · 2 suite error. Writes `<suite>.json` and `<suite>.html`. Tags: `@optional`/`@advisory`/`@known-issue` don't fail the suite; `@skip`/`@wip` skip.
