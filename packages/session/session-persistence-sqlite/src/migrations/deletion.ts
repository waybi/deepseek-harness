/**
 * Schema version 3 to 4: relaxes the event and path delete triggers so
 * Session deletion can retire an exclusively owned Segment. Nothing else
 * changes: every Segment still reachable from a Session or a child Segment
 * keeps its append-only refusal. @module
 */
import type { DatabaseSync } from 'node:sqlite'
import type { Migration } from './types.ts'

const V3_TABLES = ['cold_segments', 'events', 'segment_paths', 'segments', 'sessions']

/** Upgrades a version 3 event-row database to version 4 in place. */
export const deletion: Migration = {
  from: 3,
  to: 4,
  apply(db: DatabaseSync, { sql }): void {
    const present = new Set(db.prepare(sql.text('upgrade/3-to-4/table-names')).all().map(row => row.name))
    if (!V3_TABLES.every(name => present.has(name))) {
      throw new Error('schema version 3 is stored without the event-row tables')
    }
    db.exec(sql.text('upgrade/3-to-4/relax-delete-triggers'))
  },
}
