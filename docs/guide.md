# Guide

Everything the deck does, and how your agents get the most out of it. Settings are in [Configuration](configuration.md).

## Gestures

| Gesture | It does |
|---|---|
| Push a lane right | Answers with it. The last lane is your own words |
| Pull a lane left | Asks the agent about it. The card leaves and comes back with the reply |
| Swipe up | The next one. On a question, not now. What is longer than the screen is read to its end first |
| Swipe down | Back |
| Tap | The full message, checks and diff |

Every answer can be undone for a few seconds. Swipe the notice up to reach what is under it. Lanes that merge, deploy, publish, pay, delete or reach other people carry a mark and need the whole push. The app also wants that one held for a moment at the end, and on any other lane a quick, short push is enough.

## A repo from its address

Paste the address of a repo where you choose the one for a new agent, https, ssh or `owner/name` of GitHub, and Yolook clones it into the folder in [`projects`](configuration.md), with the git credentials of the server.

## The feed

The app asks for the deck with `GET /api/deck?feed`, and gets the order to see things in: what each agent made, one screen for each, and its question after it.

- **Each picture, film or page has the whole screen**, and nothing of it is cut. A report or a page that is longer moves with the finger, and at its end the next swipe passes. The question is the next screen, and a swipe down from it goes back to them.
- **An option is chosen on its picture too**: its lane is at the bottom of it. In the question each lane has a small one, and a tap on it goes to the large one.
- **What an agent makes keeps its order**, and agents take turns.
- **A question comes after what it is about.** One that blocks work, or brings a reply of yours, comes first, with only that before it.
- **What you saw stays seen**, on every phone, and is found again after the end. A new version of a file comes back in the place of the old one.
- **An answer leaves what it was about as seen**, also when it is given in a notice.

## Kinds of card

- **Questions** come first.
- **Unfinished**: an agent that ends without a question but leaves something undone or unchecked, or offers a next step. One lane tells it to go on, the other leaves it. An agent that only waits for a machine, another agent or its turn gets no card.
- **Finished**: a lane for each workspace whose agents are done and whose branch is merged or has no changes, and one to close them all. Each one is checked again right before closing, and it is never forced. A workspace with unsaved changes, commits that are not merged, files that git ignores and only it has, an open terminal of its own or other workspaces inside stays, and is listed with its reason. Closing one stops its terminals; its branch stays.

## Your photos and files

The clip next to your own words adds photos and files to an answer, a question or the task of a new agent. You can also let them go anywhere on the deck: they open the box of the card on screen, or the one of a new agent when that card takes no words of your own. On the iPhone that works with a screenshot you just took: hold its thumbnail, open the app with another finger and let it go. On a computer you can also paste.

Each one goes to your server, up to 100 MB unless [`limits`](configuration.md) says another size, and the agent gets its path. With no words the files are the answer. They are in the folder `given` of the state folder for 30 days, or what `limits` says. An agent that may only read its own folder needs leave for that one: for Claude Code, add it to `permissions.additionalDirectories` in its settings.

## Pictures and files

Yolook finds them in what the agent wrote since it asked, in Orca and in T3 Code alike. Nothing has to be set up.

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

**What a card shows first.** Your model looks at the question and chooses: the pictures inside a page, each on its own screen, the whole page, the part for each option, a film, or nothing. To approve the pictures of a page it shows the pictures, and to act on a report, the report. All the files stay one tap away. Without a model, or when it fails, these rules choose:

| The agent | The option gets |
|---|---|
| Draws several in one Orca visual, each under a title with the name of its option | The part under its title, drawn on the phone |
| Names a picture in the list item or under the title of an option, or names the file after it: `compact.png` | That picture |
| Shows a picture, a film or a drawn page that belongs to no option | A screen of its own, before the options, also when they are a plain yes or no |
| Writes a film, as `![Name](film.mp4)` or `[Name](film.mp4)` | The same as a picture: it has a screen of its own, and plays while it is there, with its sound unless Sound is off in Settings |
| Asks with an on-screen picker whose options have descriptions | Its description |

`yolook ask` takes them in `--text`, from the folder it runs in.

**Files.** A link, a path in `code` or a bare path, from the folder of the workspace or whole, like `docs/plan.md` or `/tmp/report.pdf`. Up to 24 for each card, of 500 MB at most, 20 MB for a page or 2 MB for text, unless [`limits`](configuration.md) says otherwise. A page shows the pictures it has inside and the ones of its folder that it names by a relative path, like `<img src="img/one.png">`, up to another 20 MB. Pictures from the internet stay out. The browser lists them in the full message, and the screens for each option are in the app and in the page inside Orca, where a document and a page that needs its scripts are a link.

## Questions on screen

Some agents ask with a picker in their own window, with one or several questions at once. Orca only takes those answers from a paired phone, so until you pair Yolook they are shown in the deck and answered in Orca:

```bash
orca pair --mobile --address 127.0.0.1   # on the machine of Orca, prints a link
yolook answer-orca                       # reads the link from stdin
```

Then each question is a step: push a lane, or mark several and go on. Nothing reaches the agent until the last push, and undo brings the card back with all its answers. A card left half way goes on where it was, on the same device.

What you give away: Orca has no smaller permission than a whole phone, which can also use terminals, files and git, start and close workspaces, and talk to agents. Yolook uses it only to read the question on screen and to answer it, after checking that it is still the same one, and connects to loopback addresses only. The key is in the state folder, in a file only your user can read, and never in a log. `yolook answer-orca --off` forgets it, and `orca pair revoke <id>` ends it. Pairing the first phone also makes an Orca that listened on loopback listen on every interface, unless it runs with `--bind`.

## Questions from scripts

Any program on the same machine can put a card in the deck and wait for the answer. `yolook` stands for `node yolook/src/cli.ts`, and `npm link` in the clone makes it a command:

```bash
yolook ask "Which region?" --option "Frankfurt" --option "Paris" --recommend 1
yolook ask "Publish the package?" --risky "Publish" --option "Wait" --why "Two breaking changes"
```

With `--no-wait`, `ask` prints the id of the card, and `yolook close <id>` takes it away when the question no longer matters, or with `--answer "Paris"` when you answered somewhere else, which your record then keeps as a decision of yours.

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

English and Spanish both work, and [`words`](configuration.md#other-languages) adds yours. A phrase answers only when most of it is about one lane, so talk in the room stays a draft. A lane with a mark has to be named by what it does: "merge", not "yes" or "the first one". A question goes to the agent at once and has no undo.

Sound goes to the server in `transcriber`, which can be any with the OpenAI transcription endpoint, and is not stored. The one in this repository runs on the CPU and needs [uv](https://docs.astral.sh/uv/), about 1.5 GB of memory and 800 MB of disk:

```bash
uv run --script deploy/transcribe.py
```

To keep it running with systemd, see [`deploy/yolook-voice.service`](../deploy/yolook-voice.service). The microphone closes when you leave the page, and in the app while a film is heard. With Sound off in Settings it stays open. Safari asks for it on every visit until you choose Allow in the settings of the website.
