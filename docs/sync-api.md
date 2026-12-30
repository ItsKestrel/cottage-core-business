# Syncing with a connected device

A connected device keeps its own copy of the business, works without signal, and syncs with the server when it can. This page describes what the server offers it, under `/sync`.

The idea: the device doesn't send rows. It sends what was done ("this form was posted"), and the server does it again on its own records, with the same rules as for anyone in the browser. The device then takes the server's rows as they are. The server always has the final say.

The types are in [`src/lib/sync/types.ts`](../src/lib/sync/types.ts), and [`tests/unit/helpers/sync-device.ts`](../tests/unit/helpers/sync-device.ts) is a small device to read along with.

## Rules for every request

- The address must be `https://`, except on `localhost`.
- `Authorization: Bearer <token>`, except when connecting. Cookies open nothing under `/sync`.
- The device's **version** and the **identity** of the records it has a copy of go in the JSON body as `version` and `identity`, or, where the body isn't JSON, in the headers `X-Sync-Version` (as JSON) and `X-Sync-Identity`.
- `version` is `{ migration, actions }`: the `when` of the last entry in `drizzle/meta/_journal.json`, and `SYNC_VERSION`. Both sides must be the same version of the app.
- Request bodies can be up to 12 MB.

A refusal is `{ code, message }`. The message can be shown as it is.

| Status | `code`         | Meaning                                                                                                    |
| ------ | -------------- | ---------------------------------------------------------------------------------------------------------- |
| 400    | `https`        | The address isn't `https://`                                                                               |
| 400    | `bad-request`  | Something is malformed or can't be done                                                                    |
| 401    | `sign-in`      | Wrong username or password                                                                                 |
| 401    | `disconnected` | The token was ended, its password changed, or its account turned off or no longer has access to everything |
| 403    | `access`       | The account can't connect, or the device is connected with another account                                 |
| 409    | `version`      | The versions differ; `older` is `server` or `device`                                                       |
| 409    | `restored`     | These are no longer the records the device copied (a restore or a replace): reconnect                      |
| 429    | `wait`         | Too many attempts to sign in                                                                               |
| 503    |                | A backup is being restored. Try again in a moment                                                          |

Anything else, such as no answer or a 500, means: try again later.

## Connecting

`POST /sync/connect` with `{ username, password, deviceId, label, version }`. `deviceId` is made once by the device and never changes. The account needs access to every area.

The answer is `{ token, identity, business, user, summary }`:

- `token` is for every other request. The server keeps only its hash. Connecting again replaces it.
- `identity` changes when the server's records are restored or replaced. `business` stays the same through a restore, so a device can tell its own business from another.
- `summary` has the business's name, how much is in it and when something was last entered, so a person can choose which side to keep.

To keep the **server's** records, take a [full copy](#a-full-copy).

To keep the **device's**, send a backup file in pieces of up to 8 MB, in order: `POST /sync/replace/upload?id=<32 hex digits>&index=0&total=3`, and so on. Then `POST /sync/replace` with `{ version, identity, upload: <that id>, person: <the device's own user id>, confirm: "REPLACE" }`. The server makes a before-restore backup first and keeps its own people, passwords and sign-ins. What `person` made becomes made by the connected account. The answer is the new `{ identity }`. Take a full copy afterwards.

`POST /sync/disconnect` ends the token. So does Disconnect in Settings, then Devices.

## Syncing

1. Upload the files of the actions waiting to be sent.
2. Send the actions, oldest first.
3. When none are waiting, receive.
4. Fetch the photos and receipts that changed.

### 1. Upload

`POST /sync/upload?action=<action id>&field=<form field>` with the file as the body, up to 10 MB. Uploading again replaces it. A file whose action never comes is removed after a week.

### 2. Send

`POST /sync/send`:

```
{ version, identity, clock, held, matches, actions }
```

- `actions`: up to 100, in the order they were done. Each has an `id` (a UUID), the time `at`, the `version` of the app that did it, and `made`: the ids given to the records it made, so later actions find them. There are three kinds:
  - `form`: a page's form, with its `url`, `fields` and `files`. An edit also has `before`, the record's form as it was when it was opened. An action worked out from a recipe, a product's contents or prices has `basis`, a copy of those rows. [`rules.ts`](../src/lib/sync/rules.ts) says which need what.
  - `sell`: something done in Selling mode.
  - `due-supplies`: supplies taken because their event's day came.
- `clock`: the device's time now. The server corrects each action's time by the difference. An action is never dated in the future, nor before the one sent ahead of it, so keep them in the order they were done, held ones in their place.
- `held`: what is waiting for the person to look at. Actions that need any of it aren't done.
- `matches`: `{ from, to }` pairs, when the person said that a new record on the device is the same as one on the server.

The answer is `{ answers, stopped }`. `answers` are for the first actions, in order. With `stopped`, the rest weren't done: send them again. If a file was missing, `missing` says which.

An action is done once. Sent again, it gets the same answer and changes nothing, so a device that got no answer simply sends it again.

| `outcome`     | Meaning                                                                                                                                                                             |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `applied`     | Done. `notices` lists made items that are now short. `replaced` is the older edit this one took the place of                                                                        |
| `newer-edit`  | Someone edited the record later, so theirs stands. `theirs` is what it says                                                                                                         |
| `turned-down` | Not done. `reason` is `refused`, `name-taken`, `record-changed`, `gone` or `unexpected`, with `messages` to show. For `name-taken`, `match` is the record that has the name already |
| `held`        | It needs something in `held`, or in an action turned down earlier in the same batch. Send it again when that's settled                                                              |

Finished work isn't refused for lack of stock: a batch that was made was made. Stock goes below zero and the item asks to be counted.

### 3. Receive

`POST /sync/receive` with `{ version, identity, since, also }`. `since` is the last change number the device has, and `also` lists the rows the device changed itself, as `{ table, key }`, where `key` is a JSON array of the row's key.

The answer is `{ upTo, rows, people, files }`, or `{ full: true }` when a full copy is needed.

- `rows` holds every row that changed and every row in `also`, as it is now. `row: null` means it's gone. In one transaction, with foreign keys checked at the end, delete them all and then insert the ones that exist. `putRows` in [`receive.ts`](../src/lib/sync/receive.ts) does this. If the check fails, take a full copy.
- `people` are ids, names and whether they're active. Passwords, PINs and access never leave the server.
- `files` lists the photos and receipts of those rows.
- `upTo` is the next `since`.

### 4. Files

`GET /sync/files/<area>/<name>` gives a file. `area` is `photos`, `receipts`, or `replaced` for a picture an edit replaced, which is kept for 90 days. A new photo can have the same name as the old one, so compare `sha256`. `GET /sync/files` lists every photo and receipt.

## A full copy

`GET /sync/copy` gives all the records as an SQLite file. The `X-Sync-Number` header is the `since` to carry on from. Then compare `GET /sync/files` with what the device has.

A device needs one when it connects, when receiving says `full`, and when it hasn't received for 90 days.
