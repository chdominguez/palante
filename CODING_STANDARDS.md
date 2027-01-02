# Coding standards

For whoever reviews a change. These are the things that no test sees; what a rule can check is in [`test/rules.test.ts`](test/rules.test.ts), and it goes there when it can. One review, with all of it at once.

## Is it the right change

- It does one thing, and the description says what changes for the person who uses it.
- It fixes the cause in the place that all callers share, not the one case of the report.
- Nothing in it is for later: no option, layer or setting that nobody uses yet.

## Could it hurt somebody

- What [SECURITY.md](SECURITY.md#how-it-is-built) promises still holds. A new route says who may call it.
- An answer never reaches a question that is not the one on screen. When in doubt it is refused, and the card stays.
- Words of an agent are data: they are drawn as text, and never become a command, an address or a path.
- Saved data of the version before still opens, and the version before still opens what this one saves. If not, the description says so.
- What fails is told to the person, with what they can do. Nothing they wrote is lost.

## Tests

- The test fails without the change, and for that reason.
- It waits for something to happen, with a limit, and not for a time to pass. A longer wait does not fix a test that fails now and then.
- It looks at what a person or a program gets, not at how it is done inside.

## Words and screens

- Short names that say what the thing is. A comment says why, when the code cannot.
- Words on screen are few, and do not explain what is already seen. The Spanish reads as written in Spanish.
- It works with the largest text, in the dark, with VoiceOver and without motion. A picture shows it.
