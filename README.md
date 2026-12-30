# Decklane

Your coding agents stop and wait for you. Decklane reads what each one needs, turns it into one card, and you answer with a swipe from your phone.

- **Push a lane right**: answer. The last lane is your own words.
- **Pull a lane left**: ask the agent about it. The card leaves and comes back with the reply.
- **Swipe up**: not now. **Swipe down**: back.
- **Tap**: the full message, checks and diff.
- **Auto voice**: say it instead. It listens and writes down what you say while the deck is on screen.

Every answer can be undone for a few seconds. Lanes that merge, deploy, publish, pay, delete or reach other people carry a mark and need the whole push, so a careless swipe does not send them.

Free, open source and self-hosted. Runs on Node with no runtime dependencies and no build step.

## Install

You need Node 24, [Orca](https://github.com/stablyai/orca) running your agents, [Tailscale](https://tailscale.com) with HTTPS on, and optionally the GitHub CLI for pull requests. To use it without Tailscale, see [Sign-in](#sign-in).

```bash
git clone <this repository> decklane && cd decklane
mkdir -p ~/.config/decklane && cp config.example.json ~/.config/decklane/config.json   # then edit it
node src/cli.ts serve
tailscale serve --bg --https 8490 http://127.0.0.1:4180
```

Open the `origin` address on your phone and add it to the home screen. To keep it running, see [`deploy/decklane.service`](deploy/decklane.service).

## Connect a phone

The phone button on the deck shows a QR code and its address, and so does the terminal:

```bash
node src/cli.ts pair
```

The code works once and for five minutes. The app trades it for a token of its own, kept in the Keychain of the phone, and no login or lasting secret is in the QR. The same screen lists the connected phones and removes them, like `devices` and `remove <id>` in the terminal. A phone cannot let others in.

The phone still has to reach the server: with Tailscale, it needs Tailscale on. A lost phone that is in your tailnet can open the web page too, so take it out of there as well.

## Config

| Key | Meaning |
|---|---|
| `origin` | The exact address you open. |
| `logins` | Who may open the deck: Tailscale logins, or accounts with `signIn`. |
| `signIn` | GitHub or Google sign-in, for a deck on its own address. |
| `owner` | Name your agents use for you, so questions can say "you". |
| `language` | `en` or `es`, for the messages your agents get. The screen follows the browser. |
| `undoSeconds`, `laterMinutes` | How long an answer can be undone, and how long "not now" lasts. |
| `orca.exclude` | Workspace names or session ids to leave out. |
| `orca.maxAgeDays` | Chats quiet for longer are left out. |
| `extractor` | Command that finds the decision in a message. |
| `transcriber` | Address of a speech server. Without it there is no auto voice. |

**Extractor.** Agents bury the question in the middle of a report, so a small model reads each final message once. The command gets the message on stdin and prints JSON that follows `{schema}`. The example runs Claude Code with a small model, no tools and no settings. Leave the key out and Decklane only finds plain questions near the end of a message.

## Auto voice

| Say | It does |
|---|---|
| A lane, or "the second one" | Answers with it |
| "Not now", "Undo", "Back" | The same as the swipes |
| "Ask why CI failed twice" | Asks the agent |
| "Answer use the green one" | Answers with your words |
| Anything else | Stays on the card as a draft. "Send it" or a push sends it, "Clear it" drops it |

English and Spanish both work. A phrase answers only when most of it is about one lane, so talk in the room stays a draft. A lane with a mark has to be named by what it does: "merge", not "yes" or "the first one". A question goes to the agent at once and has no undo.

Sound goes to the server in `transcriber`, which can be any with the OpenAI transcription endpoint, and is not stored. The one in this repository runs on the CPU and needs [uv](https://docs.astral.sh/uv/), about 1.5 GB of memory and 800 MB of disk:

```bash
uv run --script deploy/transcribe.py
```

To keep it running, see [`deploy/decklane-voice.service`](deploy/decklane-voice.service). The microphone closes when you leave the page. Safari asks for it on every visit until you choose Allow in the settings of the website.

## Sign-in

With Tailscale there is nothing to do: it already knows who you are. For a deck on its own address, behind your own HTTPS proxy, register an OAuth app with GitHub or Google and give it the callback `<origin>/auth/github/callback` or `<origin>/auth/google/callback`. Then:

```json
"logins": ["github:your-name", "google:you@example.com"],
"signIn": { "github": { "clientId": "..." }, "google": { "clientId": "..." } }
```

The client secrets are never in the config. Decklane reads them as systemd credentials named `github-secret` and `google-secret`, for example with `LoadCredentialEncrypted=github-secret` in the service. You sign in once per browser, and it lasts a year. Removing a login from the config ends its sessions.

## Questions from scripts

Any program on the same machine can put a card in the deck and wait for the answer:

```bash
decklane ask "Which region?" --option "Frankfurt" --option "Paris" --recommend 1
decklane ask "Publish the package?" --risky "Publish" --option "Wait" --why "Two breaking changes"
```

## Security

- The server listens on loopback only and trusts the login that `tailscale serve` adds. Never put another proxy in front of it, unless `signIn` is set: then that header counts for nothing and only a signed-in session opens the deck.
- Agent messages are data. They are drawn as text, and the extractor runs without tools.
- Before an answer goes out, Decklane checks that the agent has not said anything new. An old yes never approves a new question.
- Risk is marked by the model and by a word list in code. The model cannot clear a mark.
- The token for scripts can post questions and read their answers. It cannot answer.
- Programs running as your user can talk to your agents directly.
- Auto voice does not know who is speaking. Its answers have the same undo as the rest.
- Whoever opens the deck with an allowed login can answer everything. There is no second check.

## Limits

- Orca is the only agent source so far. A source is one small class: see `AgentHost` in [`src/orca.ts`](src/orca.ts).
- Questions an agent asks with an on-screen picker are shown, but have to be answered in Orca.

## Develop

```bash
npm ci && npm run typecheck && npm test
npx playwright install chromium && npm run e2e
npm run demo   # a deck of made-up agents on http://localhost:4190
```

MIT. Icons by [Phosphor](https://phosphoricons.com) (MIT), code font [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (OFL).
