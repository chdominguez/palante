# T3 Code as a source

Status: studied, not built. Read from the source of [T3 Code](https://github.com/pingdotgg/t3code) at `1824970d` (30 December 2026, server 0.1.18, orchestration protocol 2). Nothing here was run against a live T3 Code server.

**A client can list, read, send and answer through its API**, both questions and permission requests. It has no plugin system, so Palante would be an outside client.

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

## Access

```bash
t3 auth session issue --scope orchestration:read --scope orchestration:operate --ttl 30d --label palante --token-only
```

- Always pass `--scope`. The default set also covers terminals, files, source control and settings.
- There is no answer-only scope: `orchestration:operate` can also start and stop agents.
- Sessions last 30 days unless `--ttl` says otherwise.

## What to watch

- One request can hold several questions that must be answered together. `Source.answer` takes one, so a first version should show those and leave them to T3 Code.
- Requests marked `userOnly` (secrets, links) should be left to T3 Code too.
- The WebSocket accepts only the exact protocol version. When it changes, the source stops until it is updated.
- Its MCP server is not enough: `t3_pending_request` answers questions, but not permission requests.

Before merging a source, test it against a separate T3 Code server with made-up threads.
