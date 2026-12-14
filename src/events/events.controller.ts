import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post } from '@nestjs/common';
import { auditTimers } from '../domain/audit';
import { raceReport } from '../domain/results';
import { RaceEvent } from '../domain/types';
import { EventStore } from './event-store';
import { validateEvent } from './validate';

@Controller()
export class EventsController {
  constructor(private readonly store: EventStore) {}

  @Post('events')
  @HttpCode(200)
  async ingest(@Body() body: unknown) {
    const v = validateEvent(body);
    if (!v.ok) throw new BadRequestException(v.error);
    const stored = await this.store.append(v.event);
    return { accepted: true, duplicate: !stored };
  }

  /** The protocol endpoint: entered birds that arrived, fastest first. */
  @Get('races/:id/results')
  async results(@Param('id') id: string) {
    return (await this.report(id)).results;
  }

  /** Every entered bird with its status (arrived / pending and why / not arrived) and rings nobody can match. */
  @Get('races/:id/report')
  async report(@Param('id') id: string) {
    const r = raceReport(id, await this.store.all());
    if (!r) throw new NotFoundException(`race ${id} not found`);
    return r;
  }

  @Get('races')
  async races() {
    const events = await this.store.all();
    const latest = new Map<string, RaceEvent>();
    for (const e of events) if (e.type === 'race') latest.set(e.race_id, e);
    return [...latest.values()]
      .sort((a, b) => a.release_at.localeCompare(b.release_at))
      .map((r) => ({ race_id: r.race_id, release_at: r.release_at, entries: r.entries.length }));
  }

  /** The dispute: whose loft cheats with time. */
  @Get('timers/audit')
  async audit() {
    return auditTimers(await this.store.all());
  }

  @Get('health')
  health() {
    return { ok: true };
  }
}
