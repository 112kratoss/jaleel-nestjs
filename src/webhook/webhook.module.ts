import { Module } from '@nestjs/common';
import { WebhookController } from './webhook.controller';
import { WebhookService } from './webhook.service';
import { DatabaseService } from '../database/database.service';
import { MatcherModule } from '../matcher/matcher.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';

@Module({
  imports: [MatcherModule, WhatsappModule],
  controllers: [WebhookController],
  providers: [WebhookService, DatabaseService],
})
export class WebhookModule {}
