# Gherkin guidelines for VoiceOver scenarios

The deterministic runner (`vo-gherkin`) supports these phrases (`vo-gherkin steps` prints the current list):

```gherkin
Given VoiceOver is running
Given I am on the "sign-in" page          # alias from vo.config.json "pages", or a path starting with /
Given I open "https://app.example.com/x"
When I move to the web content
When I navigate to the "Email address" field   # steps until VoiceOver says the text
When I navigate to "Some text"
When I move to the next item | previous item | first item | last item
When I move to the next heading | link | form control | landmark | button | list | table | graphic | text field
When I activate the current item
When I interact with the current item
When I stop interacting
When I wait 800 ms                        # then re-reads VoiceOver's last phrase
When I read the current announcement
Then the announcement should contain "text"
Then the announcement should not contain "text"
Then the announcement should be "exact text"
Then the announcement should match /regex/
```

## Rules

- **One behaviour per scenario.** Assertions apply to the most recent announcement.
- **Assert the accessible name first,** then role/state words you've confirmed on the worker.
- Every scenario needs at least one `Then`. A scenario without assertions is reported as an error.
- Tags: `@optional` / `@advisory` / `@known-issue` report but don't fail the suite. `@skip` / `@wip` skip.
- Unknown phrasing is an **undefined step** and fails the scenario. Don't invent phrases; rephrase into the list above.
- URLs must be reachable from the Mac worker.

## vo.config.json

```json
{
  "baseUrl": "https://staging.example.com",
  "pages": { "sign-in": "/signin", "home": "/" },
  "maxSteps": 60,
  "caseSensitive": false,
  "moveToWebContent": true,
  "suiteName": "sign-in-accessibility"
}
```

## Running

```bash
export VOICEOVER_MCP_URL=https://voiceover.example.com/mcp
export VOICEOVER_MCP_TOKEN=…            # from your secret store
npx @voiceover-testing/gherkin-runner run features --config vo.config.json --out reports
# exit 0 = passed, 1 = mandatory failure, 2 = suite error (e.g. worker not ready)
```

When executing scenarios by hand through MCP tools, map each step to the matching tool (see SKILL.md) and apply the same pass/fail rules. Don't judge "close enough" yourself; use the literal string checks.
