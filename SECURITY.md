# Security

## Report a problem

Use [**Report a vulnerability**](https://github.com/chdominguez/palante/security/advisories/new) in the Security tab. It stays private until there is a fix. Please leave it out of the public issues.

Fixes go into `main`, which is the version to run.

## How it is built

- The server listens on loopback only and trusts the login that `tailscale serve` adds. Never put another proxy in front of it, unless `signIn` is set: then that header counts for nothing and only a signed-in session opens the deck.
- At `http://localhost` there is no sign-in: whoever uses this computer opens the deck, as any program of it could before. What a proxy brings is refused, and so is any other host. On a computer that you share, use Tailscale or `signIn`.
- Agent messages are data. They are drawn as text, and the extractor runs without tools.
- Before an answer goes out, Palante checks that the agent has not said anything new. An old yes never approves a new question. Each new message writes the card again, as another card, so a push on the old one is refused.
- The model may only offer answers that come from the agent's own words. One that adds a step the agent never wrote, like sending or publishing, is left out.
- Risk is marked by the model and by a word list in code. The model cannot clear a mark.
- The token for scripts can post questions, read their answers, and close the cards that scripts posted, also with an answer that you gave somewhere else. A script that waits takes that answer as yours, and so does your record. It cannot touch the cards of agents, and it cannot start agents.
- A task for a new agent goes to Orca as one argument, never through a shell. When Orca does not say whether the agent started, Palante does not start it again by itself.
- A new project is always one folder right inside `projects`. A folder that has something in it is never touched: it can be used only when it is a git repository.
- A repo is cloned only over https or ssh, into one new folder right inside `projects`, without its submodules, without running hooks, and without asking anybody for a password. It takes the same login as starting an agent. A password or token inside the address goes to that one git command and is not stored, shown or logged: later fetches use the credentials of the server.
- Only the files that an agent named can be opened, and the pictures, films, pages and documents in the folder of its chat or that git sees as changed in its workspace, unless `feed.changed` is off. They go by a number and never by a path. A relative path cannot leave the workspace, and neither can a link. What starts with a dot, what is named like a secret (`.env`, keys, tokens, credentials) and text with a private key in it are never served. Every rule is checked again each time a file is opened. An agent can name any other file that your user can read, by its whole path.
- The files you attach go to the state folder, each in a folder of its own that only your user can read, and go away after 30 days, or what `limits.attachDays` says. A client names them by an id, never by a path, and scripts cannot send any.
- A page that an agent made opens in an origin of its own, where the session and the rest of the deck are out of its reach. It loads only libraries and fonts, from the same addresses that Orca allows, and cannot go to another page.
- The page in Orca has no network. Its worker asks for what it needs, only from the server of its settings and only under `/api/`, and follows no redirect. A page that an agent made is a still picture there: nothing in it runs or loads.
- Programs running as your user can talk to your agents directly.
- Auto voice does not know who is speaking. Its answers have the same undo as the rest.
- Whoever opens the deck with an allowed login can answer everything. There is no second check.
- A phone that opens the deck with your Tailscale login, and not with a token of its own, can ask for notices too. It is in the list of phones. Once you remove any phone, a new one needs a code to get notices, so that the one you removed does not come back by itself.
- The iOS app keeps the address, its token and its settings in the phone, and no messages or sound. The files you open stay until the app starts again or you disconnect. Of the answers, only those of cards with several questions stay there, to go on with them. Its notifications show the question.
