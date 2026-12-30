# Decklane

Your coding agents stop and wait for you. Decklane reads what each one needs, turns it into one card, and you answer with a swipe from your phone.

- **Push a lane right**: answer. The last lane is your own words.
- **Pull a lane left**: ask the agent about it. The card leaves and comes back with the reply.
- **Swipe up**: not now. **Swipe down**: back.
- **Tap**: the full message, checks and diff.

Answers that merge, deploy, publish, pay, delete or reach other people need the whole push plus your passkey (Face ID, Touch ID or PIN). Every other answer can be undone for a few seconds.

Free, open source and self-hosted. Runs on Node with no runtime dependencies and no build step.

## Install

You need Node 24, [Orca](https://github.com/stablyai/orca) running your agents, [Tailscale](https://tailscale.com) with HTTPS on, and optionally the GitHub CLI for pull requests.

```bash
git clone <this repository> decklane && cd decklane
mkdir -p ~/.config/decklane && cp config.example.json ~/.config/decklane/config.json   # then edit it
node src/cli.ts serve
tailscale serve --bg --https 8490 http://127.0.0.1:4180
```

Open the `origin` address on your phone and add it to the home screen. To keep it running, see [`deploy/decklane.service`](deploy/decklane.service).

## Config

| Key | Meaning |
|---|---|
| `origin` | The exact address you open. Passkeys belong to it. |
| `logins` | Tailscale logins that may open the deck. |
| `owner` | Name your agents use for you, so questions can say "you". |
| `language` | `en` or `es`, for the messages your agents get. The screen follows the browser. |
| `undoSeconds`, `laterMinutes` | How long an answer can be undone, and how long "not now" lasts. |
| `orca.exclude` | Workspace names or session ids to leave out. |
| `orca.maxAgeDays` | Chats quiet for longer are left out. |
| `extractor` | Command that finds the decision in a message. |

**Extractor.** Agents bury the question in the middle of a report, so a small model reads each final message once. The command gets the message on stdin and prints JSON that follows `{schema}`. The example runs Claude Code with a small model, no tools and no settings. Leave the key out and Decklane only finds plain questions near the end of a message.

## Questions from scripts

Any program on the same machine can put a card in the deck and wait for the answer:

```bash
decklane ask "Which region?" --option "Frankfurt" --option "Paris" --recommend 1
decklane ask "Publish the package?" --risky "Publish" --option "Wait" --why "Two breaking changes"
```

## Security

- The server listens on loopback only and trusts the login that `tailscale serve` adds. Never put another proxy in front of it.
- Agent messages are data. They are drawn as text, and the extractor runs without tools.
- Before an answer goes out, Decklane checks that the agent has not said anything new. An old yes never approves a new question.
- Risk is marked by the model and by a word list in code. The model cannot clear a mark.
- The token for scripts can post questions and read their answers. It cannot answer.
- Programs running as your user can talk to your agents directly. The passkey protects the phone side, not your shell account.
- The first risky answer creates the passkey. `decklane passkey reset` removes it.

## Limits

- Orca is the only agent source so far. A source is one small class: see `AgentHost` in [`src/orca.ts`](src/orca.ts).
- Questions an agent asks with an on-screen picker are shown, but have to be answered in Orca.

## Develop

```bash
npm ci && npm run typecheck && npm test
npx playwright install chromium && npm run e2e
```

MIT. Icons by [Phosphor](https://phosphoricons.com) (MIT), code font [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (OFL).
