<div align="center">
  <img src="web/icon.svg" width="88" alt="">
  <h1>Yolook</h1>
  <p><strong>Your coding agents stop and wait for you. Answer them all from your phone, with a swipe.</strong></p>
  <p>
    <a href="#install">Install</a> ·
    <a href="#connect-your-phone">Connect your phone</a> ·
    <a href="docs/guide.md">Guide</a> ·
    <a href="#security">Security</a> ·
    <a href="CONTRIBUTING.md">Contribute</a>
  </p>
  <img src="docs/images/deck.gif" width="300" alt="A deck of cards on a phone. Each one has the question of an agent. A finger pushes a lane to answer, and the next card comes in.">
</div>

Ten agents, ten long reports, and in each one a question that stops the work. Yolook reads what every agent wrote, finds the decision and deals it to you as one card. You push a lane, the agent goes on, and the next card is there.

The name is YOLO + look. *You still look at the code?* Yes, the part that needs you: the question, the diff and the checks, on one card.

- **One push, one answer.** The lanes are the options that the agent gave you, with the one it recommends marked. The last lane is your own words.
- **Enough to decide.** The pull request with its checks and diff, every file the agent names and, in the app, a picture of each option.
- **Ask before you answer.** Pull a lane left and write your doubt. The card comes back with the reply.
- **Hard to get wrong.** Each answer can be undone for a few seconds. What merges, deploys, pays, deletes or reaches other people needs the whole push.
- **Nothing left behind.** Work that an agent left half done gets a card, and so do the workspaces that are ready to close.
- **Hands free.** Say the answer out loud, in English, Spanish or [your language](docs/configuration.md#other-languages), with a [speech server](docs/guide.md#auto-voice) that runs on your computer too.
- **New work too.** Start an agent from the phone, typed or dictated.

It works with [Orca](https://github.com/stablyai/orca) and [T3 Code](https://github.com/pingdotgg/t3code), on iPhone, iPad and any browser. Free, MIT, and it runs on your own computer: Node, with no dependencies to install and no build step.

Yolook is an independent, unofficial project. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. or the makers of Orca.

<table>
  <tr>
    <td width="33%"><img src="docs/images/options.png" alt="One option on a screen of its own, with its picture and what it means"></td>
    <td width="33%"><img src="docs/images/new-agent.png" alt="The box for a new agent, with its task, model, effort and repository"></td>
    <td width="33%"><img src="docs/images/recap.png" alt="The recap of a year of decisions"></td>
  </tr>
  <tr>
    <td align="center">A picture for each option</td>
    <td align="center">A new agent, from the sofa</td>
    <td align="center">Your year of decisions</td>
  </tr>
</table>

## Try it now

With [Node](https://nodejs.org) 24 or later, a deck of made-up agents on your computer:

```bash
git clone https://github.com/chdominguez/yolook
cd yolook
npm run demo
```

Open http://localhost:4190 and push a lane with the mouse.

## Install

On the computer where your agents run, you need:

- Node 24 or later
- [Orca](https://github.com/stablyai/orca) or [T3 Code](https://github.com/pingdotgg/t3code), open. With neither, the deck takes [the questions of your scripts](docs/guide.md#questions-from-scripts)
- For your phone, [Tailscale](https://tailscale.com/download) on this computer and on the phone, with [HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) on. Without it only this computer opens the deck. For one on your own domain, see [Sign-in](docs/configuration.md#sign-in)
- Optional: [Claude Code](https://claude.com/claude-code), signed in, or [another model](docs/configuration.md#extractor), which finds the question inside a long report, and the [GitHub CLI](https://cli.github.com), which brings the pull requests with their checks. From GitLab, Gitea or Bitbucket Server the cards have the changes, which come from git

Then, in a terminal of Orca, or in one where the `t3` command works (`npx t3@latest install` adds it). If you tried the demo, go out of its folder with `cd ..` and leave out the first line:

```bash
git clone https://github.com/chdominguez/yolook
node yolook/setup.js
```

It finds which of the two is there. With both, name the one to add: `node yolook/setup.js t3`.

The setup writes the settings, starts the server, gives it an address that only your Tailscale reaches, and ends with the code for your phone. In Orca it also adds the deck as a page, after asking you. Run it again whenever you like: it only does what is missing.

To keep the server running after a restart, see [Keep it running](docs/configuration.md#keep-it-running).

## Connect your phone

**In the browser**, with nothing to install: open the address that the setup shows, and add it to the home screen.

**With the app for iPhone and iPad**: scan the code. It is in the **Yolook** panel of Orca, under the phone button of the deck, and in the terminal:

```bash
node yolook/src/cli.ts pair
```

Each code works once, for five minutes.

## The app for iPhone and iPad

A native app for iOS 26 or later, with the pictures of each option full screen, haptics, notifications and VoiceOver actions for every gesture. You build it with your own Apple account, on a Mac with Xcode 27 and [XcodeGen](https://github.com/yonaskolb/XcodeGen):

```bash
cd yolook/apps/ios
echo "BUNDLE_ID = com.your-name.yolook" > Local.xcconfig   # any identifier of your own
xcodegen generate
open Deck.xcodeproj
```

Choose your team in **Signing & Capabilities**, pick your iPhone and press Run. More in [the guide of the app](docs/ios.md).

## Orca and T3 Code

| | Orca | T3 Code |
|---|---|---|
| Questions, files and pictures | ✓ | ✓ |
| On-screen questions | ✓ [after pairing](docs/guide.md#questions-on-screen) | ✓ |
| Start agents from the phone | ✓ | |
| The whole deck inside it, with keys and trackpad | ✓ [as a page](docs/orca-plugin.md) | |

Both can be on at once. [Another program](CONTRIBUTING.md#another-program-that-runs-agents) is one small class away.

## Security

- **What listens.** One server, on loopback. Tailscale gives it an address inside your tailnet, with HTTPS. Nothing is open to the internet.
- **Who gets in.** The logins in your settings, which Tailscale checks, and the phones you connect with a code. On your own domain, a GitHub or Google account from the same list.
- **Where your data is.** Settings in `~/.config/yolook`, decisions in `~/.local/state/yolook`, both in folders that only your user can read. No account, no telemetry, no server of ours.
- **Who reads the messages.** The model that you choose: the setup uses your own Claude Code, without tools. Remove `extractor` from the settings and no model reads them.
- **What an answer can do.** It goes only to the question you saw. If the agent said something new in between, the push is refused.

Whoever gets in can answer everything, so keep the list of logins yours. The whole design, and how to report a problem in private, is in [SECURITY.md](SECURITY.md).

## More

- [Guide](docs/guide.md): gestures, pictures and files, on-screen questions, questions from your scripts, what runs now, the record and auto voice
- [Configuration](docs/configuration.md): every setting, sign-in, and running it as a service
- [The app](docs/ios.md) · [The page in Orca](docs/orca-plugin.md) · [T3 Code](docs/t3-code.md)

## Contribute

Bugs, ideas and pull requests are welcome: start with [CONTRIBUTING.md](CONTRIBUTING.md).

[MIT](LICENSE). Icons, font and models of others are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
