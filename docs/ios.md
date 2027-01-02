# The app for iPhone and iPad

[`apps/ios`](../apps/ios) is a native app for iOS 26 or later: the same cards and rules as the web page, with a tutorial you learn by doing, the steps to connect, haptics, VoiceOver actions for every gesture, and the number of open cards on its icon.

## Build it

You need a Mac with Xcode 27 and [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`).

```bash
cd yolook/apps/ios
echo "BUNDLE_ID = com.your-name.yolook" > Local.xcconfig   # any identifier of your own
xcodegen generate
open Deck.xcodeproj
```

In Xcode, open the target **Deck**, choose your team in **Signing & Capabilities**, pick your iPhone and press Run. To keep the team between builds, add `DEVELOPMENT_TEAM = ` and its identifier to `Local.xcconfig`, which git ignores.

The name of the app is in [`name.xcconfig`](../name.xcconfig). The steps to connect tell people what to clone: `REPO_URL` in [`App.xcconfig`](../apps/ios/App.xcconfig), or `origin` when `scripts/mac.sh` builds it.

## Connect it

The [QR code or its address](#the-code) connects the app. The address of the deck alone is enough behind Tailscale, or with [Sign-in](configuration.md#sign-in). New cards arrive as notifications, with a button for each option: what is risky opens its card instead. They come when iOS lets the app look for them in the background, which it decides by itself, or [at once](configuration.md#notices) with a key of your own.

Their sound is [`App/notice.wav`](../apps/ios/App/notice.wav), which [`scripts/sound.py`](../apps/ios/scripts/sound.py) makes. For another one, put your file in its place and build the app again: linear PCM, and less than 30 seconds.

### The code

The phone button on the deck shows a QR code and its address, and so does the terminal:

```bash
node src/cli.ts pair
```

The code works once and for five minutes. The app trades it for a token of its own, kept in the Keychain of the phone, and no login or lasting secret is in the QR. The same screen lists the connected phones and removes them, like `devices` and `remove <id>` in the terminal. A phone cannot let others in. One connected from the terminal stays until it is removed, whatever happens to `logins`.

The phone still has to reach the server: with Tailscale, it needs Tailscale on. A lost phone that is in your tailnet can open the web page too, so take it out of there as well.

What the app does with your data is in its [privacy policy](privacy.md), which its settings open too.

## Build from another machine

Over SSH, from the machine where the clone is:

```bash
mkdir -p ~/.config/yolook && echo "MAC_HOST=my-mac" >> ~/.config/yolook/mac.conf   # more keys in the script
cd apps/ios
scripts/mac.sh test      # unit and interface tests in a simulator
scripts/mac.sh demo      # the app against servers with made-up agents
scripts/release.sh       # tags the next version of today
scripts/mac.sh ipa       # an unsigned build of that tag, to sign with your certificate
```
