# Palante

Your coding agents stop and wait for you. Palante reads what each one needs, turns it into one card, and you answer with a swipe from your phone.

- **Push a lane right**: answer. The last lane is your own words.
- **Pull a lane left**: ask the agent about it. The card leaves and comes back with the reply.
- **Unfinished**: an agent that ends without a question but leaves something undone or unchecked, or offers a next step, gets a card too, after the questions. One lane tells it to go on, the other leaves it. An agent that only waits for a machine, another agent or its turn gets none. `npm run measure` runs your extractor on made-up messages and counts how often it tells them apart.
- **Finished**: the last card has a lane for each workspace whose agents are done and whose branch is merged or has no changes, and one to close them all. Each one is checked again right before closing, and it is never forced. A workspace with unsaved changes, commits that are not merged, files that git ignores and only it has, an open terminal of its own or other workspaces inside is listed with its reason and stays. Closing one stops its terminals; its branch stays.
- **Options with pictures**: the card goes by like a feed. First the question, then each option on a screen of its own with its picture and what it means, and the lanes at the end. Tap a picture to look closer. A plain yes or no stays on one screen.
- **Files**: what the agent names opens from the card, and can be shared: pictures, PDF, video, pages, guides and code.
- **Swipe up**: not now. **Swipe down**: back.
- **Tap**: the full message, checks and diff.
- **Auto voice**: say it instead. It listens and writes down what you say while the deck is on screen.

Every answer can be undone for a few seconds. Lanes that merge, deploy, publish, pay, delete or reach other people carry a mark and need the whole push, so a careless swipe does not send them.

Free, open source and self-hosted. Runs on Node with no runtime dependencies and no build step.

## Install

You need Node 24 or later, [Orca](https://github.com/stablyai/orca) or [T3 Code](docs/t3-code.md) running your agents, [Tailscale](https://tailscale.com) with HTTPS on, and optionally the GitHub CLI for pull requests. To use it without Tailscale, see [Sign-in](#sign-in).

In a terminal of Orca:

```bash
git clone <this repository> palante; node palante/setup.js
```

It writes the [config](#config) from what Tailscale knows, starts the server, gives it an address that only your Tailscale reaches, and adds the [panel](#orca-plugin) to Orca after asking you. Press **Connect a phone** there and scan the code with the app, or open the address on your phone and add it to the home screen. Running it again only does what is missing. For T3 Code it is `node palante/setup.js t3`, and the code comes out in the terminal.

`node src/cli.ts start` runs the server in the background and `status` says whether it is up; to keep it running for good, see [`deploy/palante.service`](deploy/palante.service).

To do it by hand, copy `config.example.json` to `~/.config/palante/config.json`, edit it, and run `start` and `tailscale serve --bg --https 8490 http://127.0.0.1:4180`.

## Connect a phone

The phone button on the deck shows a QR code and its address, and so does the terminal:

```bash
node src/cli.ts pair
```

The code works once and for five minutes. The app trades it for a token of its own, kept in the Keychain of the phone, and no login or lasting secret is in the QR. The same screen lists the connected phones and removes them, like `devices` and `remove <id>` in the terminal. A phone cannot let others in. One connected from the terminal stays until it is removed, whatever happens to `logins`.

The phone still has to reach the server: with Tailscale, it needs Tailscale on. A lost phone that is in your tailnet can open the web page too, so take it out of there as well.

## Orca plugin

[`apps/orca`](apps/orca) adds a panel to the sidebar of the Orca desktop app that shows the QR code and lists the connected phones. Orca runs plugins on the machine of its window, so there are two ways to reach the server, which stays a program of its own:

- **On the same machine**, it runs the command of the clone it is in, and starts the server if it is down. Orca does not pass `PALANTE_CONFIG` or the `XDG_` folders on, so the config and the state have to be in their usual places. With [Sign-in](#sign-in), the server only starts from its service.
- **On another one**, the panel asks for the address of the deck. It works behind Tailscale, which tells the server who asks, and not with Sign-in.

[The setup](#install) adds it from its clone, which the first way needs, like `orca plugin dev load apps/orca`. For the second, open Settings › Plugins › Add plugin › From a folder in Orca, choose `apps/orca` and enable it.

## iPhone and iPad

[`apps/ios`](apps/ios) is a native app for iOS 26 or later: the same cards and rules, with a tutorial you learn by doing, the steps to connect, haptics, VoiceOver actions for every gesture, and the number of open cards on its icon. It connects with the [QR code or its address](#connect-a-phone). The address of the deck alone is enough behind Tailscale, or with [Sign-in](#sign-in). New cards arrive as notifications when iOS lets the app look for them in the background, which it decides by itself. There is no push service.

The steps to connect show the address of the repository the build came from: `scripts/mac.sh` takes it from `origin`, and `REPO_URL` sets another.

Build it on a Mac with Xcode 27 and [XcodeGen](https://github.com/yonaskolb/XcodeGen): `cd apps/ios && xcodegen generate`, open `Deck.xcodeproj`, choose your team and run. The name is in [`name.xcconfig`](name.xcconfig) and the bundle identifier in [`App.xcconfig`](apps/ios/App.xcconfig); your own values go in `Local.xcconfig`, which git ignores.

To build from another machine, over SSH:

```bash
mkdir -p ~/.config/palante && echo "MAC_HOST=my-mac" >> ~/.config/palante/mac.conf   # more keys in the script
cd apps/ios
scripts/mac.sh test      # unit and interface tests in a simulator
scripts/mac.sh demo      # the app against servers with made-up agents
scripts/release.sh       # tags the next version of today
scripts/mac.sh ipa       # an unsigned build of that tag, to sign with your certificate
```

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
| `orca.agent` | Which agent starts until you choose another: an id from `orca agent installed`. `claude` by default. |
| `projects` | Folder where new projects go, like `~/Projects`. Without it, only repos that are already in Orca can be chosen. |
| `t3.url` | Address of the server of [T3 Code](docs/t3-code.md). |
| `extractor` | Command that finds the decision, or what is left undone, in a message. |
| `work` | What runs on your machines, for the [Now](#now) list. |
| `transcriber` | Address of a speech server. Without it there is no auto voice. |

**Extractor.** Agents bury the question in the middle of a report, so a small model reads each final message once. The command gets the message on stdin and prints JSON that follows `{schema}`. The example runs Claude Code with a small model, no tools and no settings. Leave the key out and Palante only finds plain questions near the end of a message.

## Pictures and files

Palante finds them in what the agent wrote since it asked, in Orca and in T3 Code alike. Nothing has to be set up.

**A picture for each option.** The agent writes the name of the option as the caption:

```markdown
Which header do you want?

- **Compact:** one row, and the search opens with a tap
- **Tall:** the search is always in sight

![Compact](shots/compact.png)
![Tall](shots/tall.png)
```

The line that starts with the name of an option is its explanation. It can also be a row of a table, or what goes under a title. For your agents to do it every time, put this in the instructions that they read:

> When you ask me to choose between things that can be seen, save a picture of each one and show it with the name of the option as its caption: `![Name](path.png)`. Explain each option in a line that starts with its name.

These work too:

| The agent | The option gets |
|---|---|
| Draws several in one Orca visual, each under a title with the name of its option | The part under its title, drawn on the phone |
| Names a picture in the list item or under the title of an option, or names the file after it: `compact.png` | That picture |
| Shows a picture that belongs to no option | A screen of its own, before the options |
| Asks with an on-screen picker whose options have descriptions | Its description |

`palante ask` takes them in `--text`, from the folder it runs in.

**Files.** A link, a path in `code` or a bare path, from the folder of the workspace or whole, like `docs/plan.md` or `/tmp/report.pdf`. Up to 24 for each card, of 500 MB at most, or 2 MB for text. The browser lists them in the full message, and the screens for each option are only in the app.

## Now

Tap the count for the agents that are at work and for how long. With a queue of jobs, it also says when each one ends, who goes over and who waits:

```json
"work": { "command": ["my-queue", "status", "--json"], "machines": { "box1": "Desktop", "box2": "Server" }, "here": "box2" }
```

`command` is any program that prints this. `started` is in seconds since 1970 and `min` is how many minutes the job should take. A machine that is `null` does not answer. `session` is the id of the agent the job belongs to, and can be left out. `machines` gives them names, and `here` is the one the agents are on.

```json
{ "machines": { "box1": {}, "box2": null }, "jobs": [{ "name": "build", "session": "...", "state": "running", "machine": "box1", "started": 1767225600, "min": 25 }, { "name": "tests", "state": "waiting" }] }
```

## Record

Every decision is kept for good in the database of the server, with its question, when it came and when you answered, the project, the agent, the device, and whether you pushed, typed or said it. What you undo is not a decision. It never leaves your server.

`GET /api/recap?period=2026-12&zone=Europe/Madrid` counts a month or a year. Without them it is this year, in the time zone of the server. It also has what the recap of the iPhone app draws: every decision in order, the best month and its best day, the hour with the most, and one of your noes. The app has a recap for each year in its settings.

| Count | It is |
|---|---|
| `accepted` | A lane that goes ahead as proposed: a yes, the recommended one, or the only one that does not stop. Also your own words when they start with a yes |
| `denied` | A lane that stops, even when it is the recommended one: "No", "Wait", "Leave it as it is". Also your own words when they start with a no |
| `chosen` | Another of several lanes that go ahead, or several questions at once |
| `replied` | Any other words of your own |
| `asked` | A question back, which decides nothing |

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

To keep it running, see [`deploy/palante-voice.service`](deploy/palante-voice.service). The microphone closes when you leave the page. Safari asks for it on every visit until you choose Allow in the settings of the website.

## Sign-in

With Tailscale there is nothing to do: it already knows who you are. For a deck on its own address, behind your own HTTPS proxy, register an OAuth app with GitHub or Google and give it the callback `<origin>/auth/github/callback` or `<origin>/auth/google/callback`. Then:

```json
"logins": ["github:your-name", "google:you@example.com"],
"signIn": { "github": { "clientId": "..." }, "google": { "clientId": "..." } }
```

The client secrets are never in the config. Palante reads them as systemd credentials named `github-secret` and `google-secret`, for example with `LoadCredentialEncrypted=github-secret` in the service. You sign in once per browser, and it lasts a year. Removing a login from the config ends its sessions.

## Questions on screen

Some agents ask with a picker in their own window, with one or several questions at once. Orca only takes those answers from a paired phone, so until you pair Palante they are shown in the deck and answered in Orca:

```bash
orca pair --mobile --address 127.0.0.1   # on the machine of Orca, prints a link
palante answer-orca                       # reads the link from stdin
```

Then each question is a step: push a lane, or mark several and go on. Nothing reaches the agent until the last push, and undo brings the card back with all its answers. A card left half way goes on where it was, on the same device.

What you give away: Orca has no smaller permission than a whole phone, which can also use terminals, files and git, start and close workspaces, and talk to agents. Palante uses it only to read the question on screen and to answer it, after checking that it is still the same one, and connects to loopback addresses only. The key is in the state folder, in a file only your user can read, and never in a log. `palante answer-orca --off` forgets it, and `orca pair revoke <id>` ends it. Pairing the first phone also makes an Orca that listened on loopback listen on every interface, unless it runs with `--bind`.

## Questions from scripts

Any program on the same machine can put a card in the deck and wait for the answer:

```bash
palante ask "Which region?" --option "Frankfurt" --option "Paris" --recommend 1
palante ask "Publish the package?" --risky "Publish" --option "Wait" --why "Two breaking changes"
```

## Security

- The server listens on loopback only and trusts the login that `tailscale serve` adds. Never put another proxy in front of it, unless `signIn` is set: then that header counts for nothing and only a signed-in session opens the deck.
- Agent messages are data. They are drawn as text, and the extractor runs without tools.
- Before an answer goes out, Palante checks that the agent has not said anything new. An old yes never approves a new question. Each new message writes the card again, as another card, so a push on the old one is refused.
- The model may only offer answers that come from the agent's own words. One that adds a step the agent never wrote, like sending or publishing, is left out.
- Risk is marked by the model and by a word list in code. The model cannot clear a mark.
- The token for scripts can post questions and read their answers. It cannot answer, and it cannot start agents.
- A task for a new agent goes to Orca as one argument, never through a shell. When Orca does not say whether the agent started, Palante does not start it again by itself.
- A new project is always one folder right inside `projects`. A folder that has something in it is never touched: it can be used only when it is a git repository.
- Only the files that the agent of a card named can be opened, by a number and never by a path. A relative path cannot leave the workspace, and neither can a link. What starts with a dot, what is named like a secret (`.env`, keys, tokens, credentials) and text with a private key in it are never served. Every rule is checked again each time a file is opened. An agent can name any other file that your user can read, by its whole path.
- A page that an agent made opens in an origin of its own, where the session and the rest of the deck are out of its reach. It loads only libraries and fonts, from the same addresses that Orca allows, and cannot go to another page.
- Programs running as your user can talk to your agents directly.
- Auto voice does not know who is speaking. Its answers have the same undo as the rest.
- Whoever opens the deck with an allowed login can answer everything. There is no second check.
- The iOS app keeps the address, its token and its settings in the phone, and no messages or sound. The files you open stay until the app starts again or you disconnect. Of the answers, only those of cards with several questions stay there, to go on with them. Its notifications show the question.

## Limits

- The agents run in Orca or in [T3 Code](docs/t3-code.md). A source is one small class: see `Source` in [`src/source.ts`](src/source.ts).
- Questions an agent asks with an on-screen picker have to be answered in Orca, unless you [pair Palante](#questions-on-screen).

## Develop

```bash
npm ci && npm run typecheck && npm test
npx playwright install chromium && npm run e2e
npm run demo   # a deck of made-up agents on http://localhost:4190
```

MIT. Icons by [Phosphor](https://phosphoricons.com) (MIT), those of the Orca sidebar by [Lucide](https://lucide.dev) (ISC), code font [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (OFL).
