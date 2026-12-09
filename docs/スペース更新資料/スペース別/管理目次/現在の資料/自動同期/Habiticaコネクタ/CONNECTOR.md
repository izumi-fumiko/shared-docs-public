# Habitica

- `custom.habitica` connects Muse to Habitica through its REST API v3. It calls only `habitica.com`.

- The helper is `~/workspace/custom-connectors/custom.habitica/bin/habitica.py`. It wraps the reads and writes below and prints JSON.

## Connect

- The connection was registered with `credentials.request_api_access` and these details. Reuse them to reconnect:

```json
{
  "provider": "habitica",
  "auth_scheme": "api_key",
  "placement": "custom_header:x-api-key",
  "api_hosts": ["habitica.com"]
}
```

- Authentication needs two headers plus one identifier header. The registered credential supplies `x-api-key` (the API Token). The helper adds `x-api-user` from `~/workspace/custom-connectors/custom.habitica/user_id.txt` and `x-client` in the form `<user-id>-Muse`.

- Habitica's own guidance treats the User ID as a public identifier like a username. The API Token is the secret. Never put the token in this doc, a helper, a command argument, an environment variable or a log, and never ask the user to paste it in chat.

- Before the first change in a conversation, prove access with a harmless read:

```text
python3 ~/workspace/custom-connectors/custom.habitica/bin/habitica.py user
```

## Credentials

- The registered connection holds the credential. Helpers import `/opt/muse/skills/custom-connector-setup/bin/dynamic_credentials.py`, which returns an `hsurr:` surrogate and places it where the provider reads the key. Muse swaps in the real credential only on an approved request to a registered host.

- Keep redirects disabled on authenticated requests.

- On a 401 or 403, check the request first. Confirm that the helper attached the credential, that `user_id.txt` holds the matching User ID and that the host is registered.

- Only when a request that carried the credential is still rejected, call `credentials.request_api_access` with the details above and `"reconnect": true`.

## Read the account

- Read only. Returns the account data, including `profile.name` and `stats` (level, class, HP, EXP, GP). Verified on 2026-10-30.

```text
python3 ~/workspace/custom-connectors/custom.habitica/bin/habitica.py user
```

## Read tasks

- Read only. Lists tasks. Without `--type` it returns every kind. The type filter accepts `habits`, `dailys`, `todos`, `rewards` and `completedTodos`. Each task carries `id`, `text`, `type` and, for dailies and todos, `completed`. Verified on 2026-10-30 for dailys.

```text
python3 ~/workspace/custom-connectors/custom.habitica/bin/habitica.py tasks [--type dailys]
```

- The user separates apps by role (decided 2026-12-02). Habitica is the single entry point: it holds dailies plus todos whose deadline is loose or not yet set. When a todo's deadline firms up, it moves to Google Tasks (the Habitica copy is deleted, not duplicated). TickTick is being retired. Keep new tasks on the side the user chose.

## Score a task

- Writes data. Scores a habit up or down, or checks off a daily or todo with `--direction up`. Verified on 2026-11-03. The POST must carry an empty JSON body: with no body there is no Content-Length header and the API front end returns 411.

```text
python3 ~/workspace/custom-connectors/custom.habitica/bin/habitica.py score --task <taskId> --direction up
```

## Create a todo

- Writes data. Creates a To Do with `POST /tasks/user` (`type: todo`). `--notes` and `--date` (the due date, YYYY-MM-DD) are optional. Added to the helper and verified on 2026-12-02, when 14 todos were created with it.

```text
python3 ~/workspace/custom-connectors/custom.habitica/bin/habitica.py create --text TEXT [--notes TEXT] [--date YYYY-MM-DD]
```

## Create a daily

- Writes data. Creates a Daily with `POST /tasks/user` (`type: daily`, `frequency: weekly`, `everyX: 1`). `--repeat` takes a comma list of weekday keys (`m,t,w,th,f,s,su`); an empty value means every day. `--start-date` (YYYY-MM-DD) is optional. Added to the helper on 2026-12-04 for the desktop tool's daily sync, and verified the same day when the daily 筋トレ was created.

```text
python3 ~/workspace/custom-connectors/custom.habitica/bin/habitica.py create-daily --text TEXT [--notes TEXT] [--repeat m,t,w,th,f,s,su] [--start-date YYYY-MM-DD]
```

## Delete a task

- Writes data. Deletes a task with `DELETE /tasks/:id`. The helper has this command (`delete --task TASK_ID`).

## Move a task

- Writes data. Moves a task to a position (0-based) in its list order with `POST /tasks/:id/move/to/:position`. The POST must carry an empty JSON body, for the same 411 reason as scoring. Added to the helper and verified on 2026-12-02, when the 18 todos were reordered with it. To reorder a whole list, move each task to its target position in ascending order.

```text
python3 ~/workspace/custom-connectors/custom.habitica/bin/habitica.py move --task TASK_ID --to POSITION
```

## Update a task

- Writes data. Updates a task's fields with `PUT /tasks/:id`. The helper takes `--text` and `--notes`; at least one is required. Added to the helper and verified on 2026-12-02, when a description was written into the 全体マップの整備 todo's notes.

```text
python3 ~/workspace/custom-connectors/custom.habitica/bin/habitica.py update --task TASK_ID [--text TEXT] [--notes TEXT]
```

## Recover from errors

- A 429 means the rate limit was hit. Habitica allows 30 requests per 60 seconds per user. Wait for the window to pass instead of retrying at once.

- After a failed or timed-out change, check the current state with a read before trying again, because the first request may have completed.

## Limits

- The helper covers the user read, the task list, task scoring, creating todos and dailies, moving tasks, updating a task's text/notes, and deleting tasks.

- Use API v3 routes. Version 4 of the Habitica API is incomplete and the provider tells third-party tools not to use it.

## Related skills

- Use `muse.skill_search` to find other skills and `muse.connector_search` to find other connectors.
