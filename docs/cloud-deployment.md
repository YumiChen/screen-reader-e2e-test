# Cloud deployment, CI and scaling

## Recommended topology (v1)

```mermaid
flowchart TB
  subgraph Internet
    Dev[Developers' agents] --> CF
    GH[GitHub Actions ubuntu runners] --> CF
  end
  CF[Cloudflare Tunnel / HTTPS proxy<br/>voiceover.example.com] --> W
  subgraph Mac["Cloud Mac (EC2 mac2 / MacStadium / Scaleway / on-prem Mac mini)"]
    W[voiceover-mcp-server LaunchAgent<br/>127.0.0.1:3000] --> VO[VoiceOver + Safari<br/>auto-login GUI session]
  end
  W -.-> Preview[App preview deployments<br/>reachable from the Mac]
```

### Cloud Mac provisioning checklist

1. Choose a host with **GUI access** (VNC / Screen Sharing). VoiceOver can't run headless, and TCC approval needs a click.
   - AWS EC2 Mac: enable Screen Sharing, set a password for `ec2-user` (or create a worker user), connect over SSM port-forwarding + VNC.
   - MacStadium / Scaleway: Screen Sharing / VNC is standard.
2. Create a dedicated user `voworker`, log in at the GUI, and turn on **automatic login** for it (System Settings > Users & Groups; requires FileVault off or MDM-managed). Turn off screen lock and sleep (`sudo pmset -a sleep 0 displaysleep 0`), and turn off the screen saver.
3. Over Screen Sharing as `voworker`: run `deployment/macos/bootstrap.sh` and approve the dialogs.
4. `deployment/macos/install.sh`, then approve Accessibility/Automation for the `node` binary the LaunchAgent uses (preflight lists failures).
5. Set up the tunnel / proxy ([remote-access.md](remote-access.md)).
6. From your laptop: `node examples/mcp-client-config/check-connection.mjs`.

**Virtualised macOS** (Tart/Anka/UTM): VoiceOver runs, but audio devices may be missing, and every new image needs the interactive approvals. Bake them into the golden image after approving once, then validate. Preflight warns when it detects a VM.

## CI/CD

| Mode | When | File |
|---|---|---|
| Remote via MCP | Any runner. Mac worker shared with interactive users | `examples/ci-workflow/voiceover-remote.yml` |
| Self-hosted macOS runner | Dedicated Mac per repo/org | `examples/ci-workflow/voiceover-self-hosted.yml` |

Flow: PR → job → `vo-gherkin` → (MCP or local) → VoiceOver → JSON + HTML report → artifact → exit code (0 pass / 1 mandatory failure / 2 suite error). It's deterministic, with no LLM in the pass/fail path.

### Self-hosted runner requirements

- Install the runner as a **LaunchAgent** (`./svc.sh install` runs as the logged-in user), not as a LaunchDaemon. Daemons have no Aqua session.
- Same provisioning as a worker (AppleScript control, Accessibility + Automation for the runner's `Runner.Listener`/node processes).
- Label it `voiceover` and use `concurrency:` so jobs don't share the desktop.
- **GitHub-hosted macOS runners** are ephemeral VMs. Assume they lack VoiceOver AppleScript control and can't get interactive TCC approval, so this project doesn't rely on them.

## Scaling to multiple workers

v1 keeps a hard limit of **one active session per desktop**. To scale:

1. Run N Macs, each with its own `voiceover-mcp-server` and token set.
2. Simple: give each CI pipeline its own worker URL, or shard feature files across workers.
3. Later: a small **gateway** (stateless, same auth) that keeps a worker registry (polls `voiceover_health_check`), routes `voiceover_create_session` to a free worker, and pins later calls by session ID (`vo-<uuid>` → worker). `SessionManager` already exposes the `acquire / run / release` boundary a gateway would use.
4. Multiple macOS users on one Mac (fast user switching) don't help: only the console session gets reliable VoiceOver audio and focus. Scale with machines or VMs.
