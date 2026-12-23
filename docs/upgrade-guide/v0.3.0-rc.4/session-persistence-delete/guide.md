---
kind: upgrade-guide
description: "`SessionPersistence` requires a `delete(id)` implementation, and the SQLite Session database upgrades to schema version 4."
---

# Permanent Session deletion in the persistence seam

English | [中文](guide.zh.md)

## Change

`@deepseek-ai/dsh-session-persistence` previously exposed `create`/`open`/`stat`/`list`/`flush` and no way to remove a stored Session. The abstract `SessionPersistence` service now also declares `delete(id): Promise<void>`. Deletion takes the Session's write ownership, so an active write handle — including the creator handle of a created-but-unmaterialized Session — rejects with `SessionAlreadyOwnedError`; an absent id rejects with `SessionPersistenceNotFoundError`. A read handle does not block deletion. After resolution the id behaves as unknown and `create` may reuse it. Every successful delete emits `session-persistence/deleted` after the artifact is gone, and `WorkspaceRegistry` drops the deleted id from its header index, workspace accounts, archive set, and pin set.

The shipped JSONL and SQLite providers implement `delete`. The JSONL provider removes the Session directory; the SQLite provider removes the Session row and only Segments no other Session or fork reaches, so a fork keeps its shared prefix. The SQLite schema version increases from 3 to 4 to let exclusive Segment events be deleted: the first open upgrades the database in one transaction, a failed upgrade leaves it unchanged, and earlier releases refuse a version 4 database.

Affected: out-of-tree implementations of `SessionPersistence`, and profiles using `@deepseek-ai/dsh-session-persistence-sqlite` that must open an upgraded database.

## Migration

1. In each custom `SessionPersistence` backend, implement `delete(id)`: claim write ownership (reject with `SessionAlreadyOwnedError` while an active write handle exists and with `SessionPersistenceNotFoundError` for an absent id), remove the stored artifact, then emit `session-persistence/deleted` with the id. Lists, statistics, and opens must omit the id afterwards, and `create` must accept it again.
2. Emit the event once, after the artifact is removed. Listeners such as `WorkspaceRegistry` rely on it to clean up durable references; emitting before removal or not at all leaves a deleted id referenced.
3. For the SQLite provider, stop every DSH process that uses the storage root and copy `<root>/.segments/sessions.sqlite`, its `-wal` and `-shm` files, and `<root>/.segments/sessions.sqlite.cold` to a backup location. Start DSH to upgrade; earlier releases cannot open the upgraded file.
4. Confirm that `PRAGMA user_version` on `<root>/.segments/sessions.sqlite` prints `4`, and that deleting a Session in each custom backend makes `stat` return `undefined`, removes it from `list`, fires one `session-persistence/deleted` event, and lets `create` reuse the id.
