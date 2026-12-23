/** Shared persistence semantics and SQLite plugin activation. @module */
import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SessionLogOffset, SessionSeq, type SessionId } from '@deepseek-ai/dsh-session'
import { createLiveSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { meta, oneTurnLog, runPersistenceContract } from '../../session-persistence/tests/contract.ts'
import { persistenceFixture } from './fixtures/persistence.ts'
import { headSegment, storedEvents } from './fixtures/store.ts'

runPersistenceContract('sqlite', async () => {
  const fixture = await persistenceFixture()
  const backend = await fixture.mount('sqlite')
  return {
    persistence: backend.persistence,
    dispose: () => backend.context.fiber.dispose(),
    reopen: async () => {
      const reopened = await fixture.mount('sqlite')
      return { persistence: reopened.persistence, dispose: () => reopened.context.fiber.dispose() }
    },
  }
})

describe('SQLite persistence plugin', () => {
  it('registers the service before creating the database and initializes on first create', async () => {
    const fixture = await persistenceFixture()
    const { persistence } = await fixture.mount('sqlite')
    expect(persistence).toBeDefined()
    expect(await persistence.list()).toEqual([])
    expect(await readdir(fixture.root)).toEqual([])
    const writer = await persistence.create(meta('first-create'))
    await writer.flush()
    await writer.close()
    expect(await readdir(join(fixture.root, '.segments'))).toContain('sessions.sqlite')
  })

  it('stores one complete logical event stream in an independent root segment', async () => {
    const fixture = await persistenceFixture()
    const { persistence, context } = await fixture.mount('sqlite')
    const header = meta('root-segment', '/workspace')
    const events = oneTurnLog()
    const writer = await persistence.create(header)
    await writer.append(events)
    await writer.close()
    await context.fiber.dispose()
    const db = new DatabaseSync(join(fixture.root, '.segments', 'sessions.sqlite'))
    try {
      const stored = db.prepare('SELECT header FROM sessions WHERE session_id = ?').get(header.id)
      expect(JSON.parse(String(stored?.header))).toEqual({ ...header, delegationDepth: 0 })
      const head = headSegment(db, header.id)
      expect(db.prepare('SELECT parent_id, base_seq FROM segments WHERE segment_id = ?').get(head)).toEqual({ parent_id: null, base_seq: 0 })
      expect(storedEvents(db, head)).toEqual(events)
    } finally {
      db.close()
    }
  })

  it('keeps the default JSONL provider independent of SQLite storage', async () => {
    const fixture = await persistenceFixture()
    const { persistence } = await fixture.mount('jsonl')
    const writer = await persistence.create(meta('default-jsonl', '/workspace'))
    await writer.append(oneTurnLog())
    await writer.close()
    expect(await readdir(fixture.root)).not.toContain('.segments')
  })

  it('drains live Session events before provider disposal', async () => {
    const fixture = await persistenceFixture()
    const { persistence, context } = await fixture.mount('sqlite')
    await context.plugin(MemorySessionDataService)
    const session = await createLiveSession(context, { id: meta('shutdown-drain').id })
    await persistence.create(session.header)
    const events = [
      session.append('turn/start', { turn: 1 }),
      session.append('turn/end', { turn: 1, reason: { kind: 'completed' } }),
    ]
    await context.fiber.dispose()
    const reopened = await fixture.mount('sqlite')
    const reader = await reopened.persistence.open(session.id, 'read')
    expect((await reader.read()).events).toEqual(events)
    await reader.close()
  })

  it('emits one deleted event and removes the session row and its routing record', async () => {
    const fixture = await persistenceFixture()
    const { persistence, context } = await fixture.mount('sqlite')
    const deleted: SessionId[] = []
    context.on('session-persistence/deleted', (id: SessionId) => { deleted.push(id) })
    const header = meta('delete-event', '/workspace')
    const writer = await persistence.create(header)
    await writer.append(oneTurnLog())
    await writer.close()

    await persistence.delete(header.id)

    expect(deleted).toEqual([header.id])
    expect(await persistence.stat(header.id)).toBeUndefined()
    expect(await readdir(join(fixture.root, '.segments'))).not.toContain(`${header.id}.json`)
  })

  it('deletes a parent session while a fork keeps its shared prefix, then retires the shared segments with the fork', async () => {
    const fixture = await persistenceFixture()
    const { persistence } = await fixture.mount('sqlite')
    const parentHeader = meta('parent', '/workspace')
    const parentLog = oneTurnLog()
    const parent = await persistence.create(parentHeader)
    await parent.append(parentLog)
    await parent.close()

    const childHeader = { ...meta('child', '/workspace'), isSeeded: true }
    const marker = {
      type: 'session/end-seed', seq: SessionSeq(parentLog.length), time: 0, data: { inherited: true },
    } as const
    const child = await persistence.create(childHeader, {
      inheritedEventCount: SessionLogOffset(parentLog.length),
      parentSource: { sessionId: parentHeader.id, endSeq: SessionLogOffset(parentLog.length), continuation: [marker] },
    })
    await child.close()

    await persistence.delete(parentHeader.id)
    const childReader = await persistence.open(childHeader.id, 'read')
    try {
      expect((await childReader.read()).events).toEqual([...parentLog, marker])
    } finally {
      await childReader.close()
    }

    await persistence.delete(childHeader.id)
    const db = new DatabaseSync(join(fixture.root, '.segments', 'sessions.sqlite'))
    try {
      expect(db.prepare('SELECT count(*) AS count FROM sessions').get()).toEqual({ count: 0 })
      expect(db.prepare('SELECT count(*) AS count FROM segments').get()).toEqual({ count: 0 })
      expect(db.prepare('SELECT count(*) AS count FROM events').get()).toEqual({ count: 0 })
      expect(db.prepare('SELECT count(*) AS count FROM segment_paths').get()).toEqual({ count: 0 })
    } finally {
      db.close()
    }
  })

  it('deletes a session whose events are held in the cold archive and removes its archive file', async () => {
    const fixture = await persistenceFixture()
    const { persistence } = await fixture.mount('sqlite')
    const header = meta('cold-delete', '/workspace')
    const writer = await persistence.create(header)
    await writer.append(oneTurnLog())
    await writer.close()
    const db = new DatabaseSync(join(fixture.root, '.segments', 'sessions.sqlite'))
    // Simulate a persisted cold Segment: the archive file and its locator row.
    const coldDir = join(fixture.root, '.segments', 'sessions.sqlite.cold')
    try {
      await mkdir(coldDir, { recursive: true })
      const archiveName = '00000000-0000-4000-8000-000000000001'
      await writeFile(join(coldDir, `${archiveName}.jsonl.zst`), 'cold')
      db.prepare('INSERT INTO cold_segments (segment_id, archive, sha256, bytes) VALUES ((SELECT head_segment_id FROM sessions WHERE session_id = ?), ?, ?, ?)')
        .run(header.id, archiveName, 'a'.repeat(64), 4)
      db.prepare('UPDATE events SET codec = 254, data = X\'\' WHERE segment_id = (SELECT head_segment_id FROM sessions WHERE session_id = ?)').run(header.id)
    } finally {
      db.close()
    }

    await persistence.delete(header.id)
    expect(await persistence.stat(header.id)).toBeUndefined()
    expect(await readdir(coldDir)).toEqual([])
    const reopened = new DatabaseSync(join(fixture.root, '.segments', 'sessions.sqlite'))
    try {
      expect(reopened.prepare('SELECT count(*) AS count FROM cold_segments').get()).toEqual({ count: 0 })
    } finally {
      reopened.close()
    }
  })

  it('deletes a Session imported from legacy JSONL together with its retained JSONL source', async () => {
    const fixture = await persistenceFixture()
    const legacy = await fixture.mount('jsonl')
    const header = meta('legacy-import-delete', '/workspace')
    const writer = await legacy.persistence.create(header)
    await writer.append(oneTurnLog())
    await writer.close()
    await legacy.context.fiber.dispose()

    const { persistence, context } = await fixture.mount('sqlite')
    const deleted: SessionId[] = []
    context.on('session-persistence/deleted', (id: SessionId) => { deleted.push(id) })
    const reader = await persistence.open(header.id, 'read')
    expect((await reader.read()).events).toEqual(oneTurnLog())
    await reader.close()

    await persistence.delete(header.id)

    expect(deleted).toEqual([header.id])
    expect(await persistence.stat(header.id)).toBeUndefined()
    expect(await persistence.list()).toEqual([])
    const legacyAfter = await fixture.mount('jsonl')
    expect(await legacyAfter.persistence.list()).toEqual([])
  })
})
