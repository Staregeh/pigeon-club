import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Pool } from 'pg';
import { ClubEvent } from '../domain/types';
import { dedupKey } from './validate';

/**
 * Append-only event log in Postgres. The only state the app keeps: results and audits
 * are computed from it on read, so late, repeated and out-of-order events need no special path.
 */
@Injectable()
export class EventStore implements OnModuleInit, OnModuleDestroy {
  private pool = new Pool({ connectionString: process.env.DATABASE_URL });

  async onModuleInit(): Promise<void> {
    // Postgres may still be starting even after the healthcheck flips; retry briefly.
    for (let i = 0; ; i++) {
      try {
        await this.pool.query(`
          CREATE TABLE IF NOT EXISTS events (
            id          BIGSERIAL PRIMARY KEY,
            dedup_key   TEXT NOT NULL UNIQUE,
            type        TEXT NOT NULL,
            payload     JSONB NOT NULL,
            received_at TIMESTAMPTZ NOT NULL DEFAULT now()
          )`);
        return;
      } catch (err) {
        if (i >= 30) throw err;
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  /** Returns false when the event was already stored (a retry). Either way the sender gets 2xx. */
  async append(event: ClubEvent): Promise<boolean> {
    // Hash keeps the unique index small even for big race payloads.
    const key = createHash('sha256').update(dedupKey(event)).digest('hex');
    const res = await this.pool.query(
      'INSERT INTO events (dedup_key, type, payload) VALUES ($1, $2, $3) ON CONFLICT (dedup_key) DO NOTHING',
      [key, event.type, event],
    );
    return res.rowCount === 1;
  }

  /** All events in the order received (the last race version wins, see domain/results). */
  async all(): Promise<ClubEvent[]> {
    const res = await this.pool.query<{ payload: ClubEvent }>('SELECT payload FROM events ORDER BY id');
    return res.rows.map((r) => r.payload);
  }
}
