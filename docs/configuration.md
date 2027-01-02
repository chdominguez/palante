# Configuration

[The setup](../README.md#install) writes `~/.config/yolook/config.json` for you. `YOLOOK_CONFIG` names another file. Only `origin` is always needed. A value that cannot be stops the server with the name of its key, and a key that nobody reads is told in the log.

| Key | Meaning |
|---|---|
| `origin` | The exact address you open. At `http://localhost` and a port, only this computer opens the deck, and nobody has to sign in. |
| `port` | Where the server listens on this computer. 4180 by default. |
| `logins` | Who may open the deck: Tailscale logins, or accounts with `signIn`. |
| `signIn` | GitHub or Google sign-in, for a deck on its own address. |
| `owner` | Name your agents use for you, so questions can say "you". |
| `language` | The code of your language, for the messages your agents get and for auto voice. Those messages are in English and Spanish, and any other language gets them in English. The screen follows the browser. |
| `words` | What short texts mean in [other languages](#other-languages) than English and Spanish. |
| `undoSeconds`, `laterMinutes` | How long an answer can be undone, and how long "not now" lasts. |
| `orca.command`, `t3.command` | How to call each program, as a list, when it is not on the path: `["/opt/orca/bin/orca"]`. |
| `orca.exclude` | Workspace names or session ids to leave out. |
| `orca.maxAgeDays` | Chats quiet for longer are left out. |
| `orca.agent` | Which agent starts until you choose another: an id from `orca agent installed`. The first of that list by default. |
| `projects` | Folder where new projects and the repos you clone go, like `~/Projects`. Without it, only repos that are already in Orca can be chosen. |
| `t3.url` | Address of the server of [T3 Code](t3-code.md). |
| `extractor` | Command that finds the decision, or what is left undone, in a message. |
| `screens` | Command that chooses what a card shows before its options, like the one of `extractor`. By default that same one, if it has `{prompt}` in it, and `false` leaves it to fixed rules. |
| `feed` | What agents make while they work, see [below](#feed). |
| `modelSeconds` | How long a model may take for each of them. 120 by default. |
| `lookSeconds`, `quietSeconds` | How often your agents are looked at, and how long one has to be quiet before its last message is read. 4 and 8 by default. |
| `timeZone` | Where your day starts, like `Europe/Paris`, when the computer is in another one. |
| `limits` | What a card takes of the files that an agent names: `{ "fileMB": 500, "textMB": 2, "pageMB": 20, "files": 24, "screens": 10 }`, and how much of a pull request and of today's answers is listed: `{ "changedFiles": 60, "changedLines": 400, "done": 12 }`. Write only the ones you change. |
| `limits.attachMB`, `limits.attachDays` | How large a file that you give to an agent may be, and how long it stays on the server. 100 and 30 by default, and with 0 MB there is no clip. |
| `work` | What runs on your machines, for the [Now](guide.md#now) list. |
| `push` | Your key for [notices that arrive at once](#notices) in the app. |
| `transcriber` | Address of a speech server. Without it there is no auto voice. |
| `stateDir` | Folder of the decisions. `~/.local/state/yolook` by default. |

## Extractor

Agents bury the question in the middle of a report, so a small model reads each final message once. The command gets the message on stdin and prints JSON that follows `{schema}`. The example runs Claude Code with a small model, no tools and no settings. Leave the key out and Yolook only finds plain questions near the end of a message. `npm run measure` runs yours on made-up messages and counts how often it tells a question, loose ends and finished work apart.

[`deploy/model.ts`](../deploy/model.ts) asks any server with the OpenAI chat endpoint instead: Ollama, LM Studio or llama.cpp on your own computer, or a provider. Give it the address and the model:

```json
"extractor": ["node", "/home/sam/yolook/deploy/model.ts", "http://127.0.0.1:11434/v1", "qwen2.5:7b", "{prompt}", "{schema}"]
```

For a server that wants a key, put it in a file that only you can read and start the command with `"env", "MODEL_KEY_FILE=/home/sam/.config/yolook/model.key"`. Measure a small model before you trust it: one of 3 billion parameters took questions for finished work. Without a graphics card, a model may need a higher `modelSeconds`, and its server room for 8,000 tokens.

When an agent leaves pictures, films or pages with its question, the command is asked a second time for that card: which of them the answer needs, and in what order. A card with nothing to show costs no second call, and `"screens": false` saves them all. It gets a list of what was found, with the captions, sizes and titles, and picks by number, so it cannot bring any other file. If it fails, fixed rules choose. `npm run measure:screens` counts how often yours is right, how long it takes and what it uses.

## Other languages

Your agents can write in any language, and the model of `extractor` understands them. Some rules read only a few words, with no model: which option needs the whole push, which one is a no for your record, and what you say with auto voice. They know English and Spanish, and `words` gives them yours. This is German:

```json
"language": "de",
"words": {
  "risky": ["zusammenführ*", "bereitstell*", "veröffentlich*", "lösch*", "entfern*", "bezahl*", "kaufen", "send*", "verschick*"],
  "no": ["nein", "nicht", "noch nicht", "warten", "abwarten"],
  "yes": ["ja", "gerne", "klar"],
  "later": ["später", "jetzt nicht"], "back": ["zurück", "rückgängig"],
  "send": ["absenden", "abschicken"], "clear": ["verwerfen"],
  "ask": ["frag", "frage"], "answer": ["antworte"]
}
```

A word with a star counts with any ending. `risky` counts anywhere in an option, and `no` and `yes` where it starts. The others are what you say: `ask` and `answer` go before your own words, and the rest are all of it. In a language without spaces, like Japanese, a word counts anywhere. Neither these words nor the model ever take a mark away.

## Feed

The feed of the app has what your agents make while they work, also when they ask nothing. All of these are optional:

```json
"feed": { "everySeconds": 60, "wordsMinutes": 15, "days": 3, "changed": true, "perFolder": 6, "ageHours": 12, "seen": 60 }
```

| Key | Meaning |
|---|---|
| `feed.command` | Command that chooses what is worth a screen, with its title and its order, like the one of `screens`. The same one by default, and `false` leaves it to fixed rules: what an agent puts in sight, and how each task ended. |
| `feed.everySeconds` | How often an agent that is at work is looked at. |
| `feed.wordsMinutes` | How long its words wait for something to see, or for the end of the task, before the command reads them alone. Less tells you sooner and asks the model more often. |
| `feed.days` | What is older leaves the feed. |
| `feed.changed` | Also offers pictures, films, pages and documents that changed in the workspace and that the agent does not name. Git says which, so what it ignores stays out, and so does a workspace that several agents share. |
| `feed.perFolder` | How many files of one folder are offered at a time, the newest: more of them are often the frames of a film. |
| `feed.ageHours` | How fast a screen goes down with its age. Less puts what is new before what matters more. |
| `feed.seen` | How many of those already seen stay at the end, to go back to them. |

The command gets what the agent said, its task, the titles of its last screens and a list of the files, and picks them by number. It never sees the files themselves.

With an `extractor` that has `{prompt}` in it, this is on by itself. It asks the model again for each piece of news, which counts against your plan or costs money, besides what your questions take: about 4 or 5 calls an hour for each agent at work, measured for 25 minutes with about 12 of them, and one more for each agent when it starts. `"feed": { "command": false }` turns it off, and the feed goes on with the fixed rules.

`npm run measure:feed` counts how often yours is right, how long it takes and what it costs.

## By hand

Copy `config.example.json` to `~/.config/yolook/config.json`, edit it, and run:

```bash
node src/cli.ts start
tailscale serve --bg --https 8490 http://127.0.0.1:4180
```

## Keep it running

`node src/cli.ts start` runs the server in the background, and `status` says whether it is up. To start it with the computer, `service` prints a service with the paths of your clone and the programs on your path. Run it in a terminal where your agents work.

On Linux, with systemd:

```bash
mkdir -p ~/.config/systemd/user && node src/cli.ts service > ~/.config/systemd/user/yolook.service
systemctl --user daemon-reload && systemctl --user enable --now yolook
loginctl enable-linger
```

On a Mac:

```bash
node src/cli.ts service > ~/Library/LaunchAgents/yolook.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/yolook.plist
```

After a change in the settings, start it again: `systemctl --user restart yolook`, or `launchctl kickstart -k gui/$(id -u)/yolook` on a Mac. Without a service, end the process that the first line of `~/.local/state/yolook/serve.log` names, and run `start`.

## From Palante

The project was called Palante. An install from then keeps its settings, decisions, phones, sign-ins, service and `PALANTE_CONFIG`. Update the clone you have, in the folder where it is, and restart its service by the name it already has, like `systemctl --user restart palante`. The steps in the app make a new clone, so to connect another phone run `node src/cli.ts pair` in yours.

In Orca the id of the plugin is `yolook` now. After the update, run `node setup.js` again: it adds the page with its new id, keeps its address and removes the old one. If you had added it with "From a folder", on a computer without the server, do that there by hand, from the updated clone:

```bash
orca plugin install "./web"   # approve it with the command it shows, and give the page its address
orca plugin uninstall local.palante
```

Build the app with the `BUNDLE_ID` you had: another one is another app on the phone.

If you had run `npm link`, this updates the clone and adds the command `yolook`. `palante` goes on as another name for it:

```bash
git checkout src/cli.ts && git pull   # npm link had changed the permissions of that file
npm uninstall -g palante && npm link
```

To give the service its new name, disable the old one first: both use the same port.

## Notices

The [app](ios.md) looks for new cards when iOS lets it, which can take long. With a paid Apple Developer account, your server can send them through Apple's push service, and nothing of anybody else is in between:

1. At [developer.apple.com](https://developer.apple.com/account/resources), open the identifier of your app and turn on **Push Notifications**.
2. Under **Keys**, make a key with **Apple Push Notifications service (APNs)** and download it. Apple lets you do that once.
3. Put it where only you can read it: `mv AuthKey_*.p8 ~/.config/yolook/push.p8 && chmod 600 ~/.config/yolook/push.p8`
4. Add it to the config and start the server again:

```json
"push": { "key": "~/.config/yolook/push.p8", "keyId": "ABC123DEFG", "teamId": "DEF123GHIJ", "topic": "com.your-name.yolook", "sandbox": true }
```

5. Add `PUSH_ENTITLEMENTS = App/Push.entitlements` to `apps/ios/Local.xcconfig` and [build the app](ios.md#build-it) again.

`topic` is the `BUNDLE_ID` of the app. `sandbox` is `true` for an app signed for development, as Xcode does when it runs it on your phone, and `false` for one signed for distribution. Apple carries the title, the question and its options. Without `push`, or when the app is signed without the permission, all goes on as before.

It does not matter how the phone was connected, with a code or by the address of the deck alone. Once you have removed a phone, a new one needs the code. When no phone gives its address, the log of the server says so.

## Sign-in

With Tailscale, or on this computer alone, there is nothing to do. For a deck on its own address, behind your own HTTPS proxy, register an OAuth app with GitHub or Google and give it the callback `<origin>/auth/github/callback` or `<origin>/auth/google/callback`. Then:

```json
"logins": ["github:your-name", "google:you@example.com"],
"signIn": { "github": { "clientId": "..." }, "google": { "clientId": "..." } }
```

The client secrets are never in the config. Put each one in a file that only you can read, and name it next to its `clientId`: `"secretFile": "~/.config/yolook/github-secret"`. With systemd they can also be credentials named `github-secret` and `google-secret`, for example with `LoadCredentialEncrypted=github-secret` in the service. You sign in once per browser, and it lasts a year. Removing a login from the config ends its sessions.
