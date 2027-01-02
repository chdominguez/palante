# Contributing

Bugs and ideas go in the [issues](https://github.com/chdominguez/yolook/issues). For a large change, open one first, so the work is not done twice. A security problem goes [in private](SECURITY.md).

## Set up

```bash
npm ci
npm run demo                       # a deck of made-up agents on http://localhost:4190
npm run typecheck && npm test
npx playwright install chromium && npm run e2e
```

You need Node 24 or later. Neither Orca, T3 Code nor Tailscale is needed: the demo and the tests bring their own agents. Node runs the TypeScript as it is, so there is nothing to build.

The app, on a Mac with Xcode 27 and XcodeGen:

```bash
cd apps/ios
xcodegen generate
xcodebuild test -project Deck.xcodeproj -scheme Deck -destination 'platform=iOS Simulator,name=iPhone 17' -parallel-testing-enabled NO CODE_SIGN_IDENTITY=-
```

## Before a push

```bash
npm run check
```

Types, the tests of the server and, when the app changed, its unit tests and the interface tests that the change edits, on the Mac that [`apps/ios/scripts/mac.sh`](apps/ios/scripts/mac.sh) is set to use. Its last line says `check: GREEN` or `check: RED`, and what was not tested. CI runs all the tests.

### The app, before a merge

GitHub has few Macs to give, and the tests of the app can wait an hour for them. Who can push to this repository runs them all on Macs of their own, on a branch that is up to date with main:

```bash
git push && npm run ios
```

It tests the commit that was pushed, runs what fails once more, and leaves the result on GitHub as the status `iOS on own Macs` of that commit. With that one and CI in green the change can be merged: nobody waits for GitHub's Macs, which run the same tests on main afterwards. The Macs are reached over SSH from your machine, with the settings of [`mac.sh`](apps/ios/scripts/mac.sh). Never make one a runner of a public repository: a pull request of anybody could run code on it.

A pull request from a fork runs these tests on GitHub.

## Where things are

| Folder | What |
|---|---|
| `src` | The server: agents, cards, answers, sign-in |
| `web` | The web page, in plain JavaScript. `orca.html` and `worker.mjs` make it a page of Orca |
| `apps/ios` | The app |
| `apps/orca` | The panel for Orca before 1.4.330 |
| `deploy` | Services for Linux, and the speech server |
| `test`, `e2e` | Tests, the demo deck and its made-up agents |

## What a pull request needs

- One change, with a test that fails without it.
- No runtime dependencies and no build step.
- Code, comments and docs in English. Words on screen in English and Spanish: [`web/strings.js`](web/strings.js) and the string catalogs of the app.
- Only made-up people, projects and addresses in tests and pictures.
- Nothing of your own machine in the repository. It goes in the settings.

[CODING_STANDARDS.md](CODING_STANDARDS.md) is what a review looks at. A label says whether the change is hard to undo: sign-in, pairing, keys and saved data. Those are read whole before they are merged.

What the rules in [SECURITY.md](SECURITY.md#how-it-is-built) promise has to hold after your change.

## Another program that runs agents

Write a class with the interface `Source` in [`src/source.ts`](src/source.ts): list the agents, read a chat and send a message. Starting agents, answering on-screen questions and closing workspaces are optional. [`src/t3.ts`](src/t3.ts) is an example, and [its notes](docs/t3-code.md) say how it maps.

## License

What you send is under the [MIT license](LICENSE) of the project.
