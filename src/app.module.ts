import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { DatabaseModule } from './database/database.module';
import { WebhookModule } from './webhook/webhook.module';
import { MatcherModule } from './matcher/matcher.module';
import { WhatsappModule } from './whatsapp/whatsapp.module';
import { TasksModule } from './tasks/tasks.module';

@Module({
  imports: [
    // Load environment variables
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    
    // Enable scheduled tasks
    ScheduleModule.forRoot(),
    
    // Core modules
    DatabaseModule,
    WebhookModule,
    MatcherModule,
    WhatsappModule,
    TasksModule,
  ],
})
export class AppModule {}
