import { Module } from '@nestjs/common';
import { MatcherService } from './matcher.service';
import { DatabaseService } from '../database/database.service';

@Module({
  providers: [MatcherService, DatabaseService],
  exports: [MatcherService],
})
export class MatcherModule {}
