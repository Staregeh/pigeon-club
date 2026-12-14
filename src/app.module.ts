import { Module } from '@nestjs/common';
import { EventStore } from './events/event-store';
import { EventsController } from './events/events.controller';

@Module({ controllers: [EventsController], providers: [EventStore] })
export class AppModule {}
