# T3 Code as a source

Status: built in [`src/t3.ts`](../src/t3.ts). Tried against a separate [T3 Code](https://github.com/pingdotgg/t3code) server, version 0.1.18 with orchestration protocol 2, whose agents were a stand-in for Claude with made-up threads.

```bash
node setup.js t3
```

adds `"t3": {}` to the config. Its server has to be running on the same machine. With another port, set `"t3": { "url": "http://127.0.0.1:3773" }`.

## How it maps to `Source`

| `Source` | T3 Code |
|---|---|
| `agents`, `places` | `GET /api/orchestration/shell`: title, status, branch, worktree path, pull request, `pendingRuntimeRequest` |
| `read` | `GET /api/orchestration/threads/:threadId`. Question text and options are in the `user_input_request` and `approval_request` items |
| `send` | WebSocket `orchestration.dispatchCommand`, command `message.dispatch` |
| `answer` | WebSocket `orchestration.dispatchCommand`, command `runtime-request.respond` with `threadId`, `requestId` and either `answers` (keyed by question id) or `decision` |

- `decision` is `accept`, `acceptForSession`, `acceptAlways`, `decline` or `cancel`.
- The server refuses an answer when the request is not pending any more, so a late answer cannot reach another question.
- The WebSocket speaks Effect RPC in JSON. A ticket from `POST /api/auth/websocket-ticket` opens `/ws?orchestrationProtocol=2&wsTicket=…`. The HTTP routes take the header `x-t3-orchestration-protocol`.
- A working client to copy from: `apps/server/scripts/verify-background-live.ts`.

## Pictures and files

The same as in Orca: see [Pictures and files](../README.md#pictures-and-files). Paths count from the worktree of the thread, or from the folder of its project. The description of each option in a `user_input_request` goes with it.

## Access

Palante gets a session of its own from the command of T3 Code, keeps it in memory and gets another when it ends:

```bash
t3 auth session issue --scope orchestration:read --scope orchestration:operate --ttl 1d --label palante --token-only
```

- Always with `--scope`. The default set also covers terminals, files, source control and settings.
- There is no answer-only scope: `orchestration:operate` can also start and stop agents.

## Limits

- Secrets, links and questions that ask for a number of options are shown, and answered in T3 Code.
- A permission for a command that does not fit whole in a card is given in T3 Code too. Words instead of a yes count as a no with its reason.
- Starting an agent from the deck is for Orca only.
- Threads that agents start for themselves, and those settled or archived, are left out.
- The server accepts only the exact protocol version. When it changes, the source stops until it is updated.

Before changing the source, try it against a separate T3 Code server with made-up threads.
