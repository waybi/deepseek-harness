---
kind: upgrade-guide
description: "`SessionPersistence` 要求实现 `delete(id)`，且 SQLite Session 数据库升级到 schema 版本 4。"
---

# 持久层 seam 的永久会话删除

[English](guide.md) | 中文

## 变更

`@deepseek-ai/dsh-session-persistence` 此前暴露 `create`/`open`/`stat`/`list`/`flush`，无法移除已存储的 Session。抽象 `SessionPersistence` 服务现在还声明 `delete(id): Promise<void>`。删除会取得该 Session 的写所有权，因此活跃写句柄——包括已创建但未实体化 Session 的创建句柄——会以 `SessionAlreadyOwnedError` 拒绝；不存在的 id 会以 `SessionPersistenceNotFoundError` 拒绝。读句柄不会阻止删除。完成后该 id 表现为未知，`create` 可以复用它。每次成功删除会在产物移除后发出 `session-persistence/deleted`，`WorkspaceRegistry` 会从 header 索引、工作区账本、归档集合和置顶集合中丢弃该 id。

随产品交付的 JSONL 与 SQLite 提供者都实现了 `delete`。JSONL 提供者移除 Session 目录；SQLite 提供者移除 Session 行，以及仅无其他 Session 或 fork 可达的 Segment，因此 fork 保留其共享前缀。SQLite schema 版本从 3 升到 4，以便删除独占 Segment 的事件：首次打开会在一个事务中升级数据库，升级失败则文件保持不变，而更早的版本会拒绝版本 4 数据库。

受影响的是仓库外的 `SessionPersistence` 实现，以及必须打开已升级数据库的 `@deepseek-ai/dsh-session-persistence-sqlite` profile。

## 迁移

1. 在每个自定义 `SessionPersistence` 后端中实现 `delete(id)`：取得写所有权（存在活跃写句柄时以 `SessionAlreadyOwnedError` 拒绝，不存在 id 时以 `SessionPersistenceNotFoundError` 拒绝），移除已存储产物，然后以该 id 发出 `session-persistence/deleted`。此后 `list`、`stat` 和打开操作必须忽略该 id，`create` 必须能再次接受它。
2. 在产物移除后只发出一次事件。`WorkspaceRegistry` 等监听者依赖它清理持久引用；在移除前发出或完全不发出都会留下对已删除 id 的引用。
3. 使用 SQLite 提供者时，停止所有使用该存储根目录的 DSH 进程，并把 `<root>/.segments/sessions.sqlite`、其 `-wal` 与 `-shm` 文件以及 `<root>/.segments/sessions.sqlite.cold` 复制到备份位置。启动 DSH 完成升级；更早的版本无法打开升级后的文件。
4. 确认 `<root>/.segments/sessions.sqlite` 的 `PRAGMA user_version` 输出 `4`，并确认在每个自定义后端中删除 Session 后，`stat` 返回 `undefined`、`list` 中不再出现该 Session、恰好触发一次 `session-persistence/deleted` 事件，且 `create` 可以复用该 id。
