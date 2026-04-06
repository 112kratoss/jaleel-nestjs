import { Module } from '@nestjs/common';
import { InactivityTask } from './inactivity.task';
import { DatabaseService } from '../database/database.service';
import { WhatsappModule } from '../whatsapp/whatsapp.module';

@Module({
  imports: [WhatsappModule],
  providers: [InactivityTask, DatabaseService],
})
export class TasksModule {}
