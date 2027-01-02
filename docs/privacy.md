# Privacy policy of the app

2 January 2027

Yolook for iPhone and iPad shows the questions of your coding agents, from a server that you run on your own computer. The app talks to that server. **The makers of Yolook have no server in between, and the app sends them nothing.** There is no account with us, no analytics, no ads, no tracking and no code of other companies inside.

## What the app uses, and where it goes

| What | What for | Where it goes |
|---|---|---|
| Your answers, questions and tasks | To pass them on to your agents | Your server |
| Your voice, while the microphone button is on | To turn what you say into an answer or a task | Your server, which passes the sound to the speech server of its settings. The app does not keep it |
| The photos and files that you attach | To give them to an agent | Your server, which deletes them after 30 days unless its settings say otherwise |
| The camera | To read the QR code that connects the app | Nowhere: the picture stays in the phone and is not saved |
| The name of the phone | To list your connected phones | Your server |
| The address that Apple gives the phone for notifications, only if your server sends them | To tell you about a new question | Your server, and Apple, which delivers them. They carry the title, the question and its options |

You choose each photo and file yourself, and the app sees no others. Camera, microphone and notifications each wait for your permission, and you can take it back in the Settings of iOS. The app works without them: type the address instead of scanning it, and push a lane instead of speaking.

## What stays on the phone

- The address of your server and your settings.
- The token that lets this phone in, in the Keychain, on this device only.
- A task you have not sent yet, and your answers so far to a card with several questions.
- The files you open, until the app starts again.

**Disconnect**, in the settings of a phone that you connected with a code or an account, deletes the token and the opened files. On the server, you can remove any phone from its list. Deleting the app deletes its settings and files; disconnect first, and the token goes too.

## Who else can receive something

- **The services that you choose for your server**, like the model that reads the messages of your agents, or a proxy such as Tailscale. Their own policies apply.
- **GitHub or Google**, if your server asks for one of those accounts to sign in.
- **Libraries and fonts of a page.** A page that an agent made can load them from jsDelivr, unpkg, cdnjs, esm.sh and Google Fonts, which then see the network address of the phone, as with any web page.
- **Apple.** With TestFlight, Apple gives the makers of the app the model and system of the device, how many times the app was opened, its crashes, and the feedback and screenshots that you decide to send. If you join through a public link, your name and email are not shown. [Apple's policy](https://www.apple.com/legal/privacy/) applies.

We sell nothing and share nothing, because the app sends us nothing. To see, correct or delete what your server keeps, go to its folders on your own computer: [`~/.config/yolook` and `~/.local/state/yolook`](configuration.md).

## Questions

Open an [issue](https://github.com/chdominguez/yolook/issues), or write [in private](https://github.com/chdominguez/yolook/security/advisories/new). A change in this policy is a change in this file, and its history shows them all.
