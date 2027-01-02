# The page in Orca

[`web`](../web) is also a plugin for the Orca desktop app, from version 1.4.330 on: the whole deck as a page of Orca, in its colours and as wide as its window. It has the feed with what your agents made, their questions, who is at work, and the code that connects a phone. It remembers the card you were on and the words you had not sent.

The keys work once the page has the focus: click it, or press `Tab`.

| Key | What it does |
|---|---|
| `1` to `9` | Answers with that option. Hold it for one that is hard to undo |
| `↓` `↑` | Next or not now, and back |
| `←` `→` | Turns what the question is about |
| `?` | Asks the agent |
| `N` | New agent |
| `Enter` | Goes on, in a question with several steps |
| `⌘ Enter` or `Ctrl Enter` | Sends what you wrote |
| `Z` | Undo |

On a trackpad, two fingers push an option or change the card, and with a mouse you drag them.

Orca runs plugins on the machine of its window, so there are two ways to reach the server, which stays a program of its own:

- **On the same machine**, it runs the command of the clone it is in, and starts the server if it is down. Orca does not pass `PALANTE_CONFIG` or the `XDG_` folders on, so the config and the state have to be in their usual places. With [Sign-in](configuration.md#sign-in), the server only starts from its service.
- **On another one**, the page asks for the address of the deck. It works behind Tailscale, which tells the server who asks, and not with Sign-in.

[The setup](../README.md#install) adds it from its clone, which the first way needs, like `orca plugin dev load web`. For the second, open Settings › Plugins › Add plugin › From a folder in Orca, choose `web` and enable it.

## Before Orca 1.4.330

[`apps/orca`](../apps/orca) is a panel for the sidebar with the code and the connected phones. The setup adds it when Orca is older than the page needs. After you update Orca, run the setup again to change it for the page.
