import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';

@Injectable()
export class InactivityTask {
  private readonly logger = new Logger(InactivityTask.name);

  constructor(
    private databaseService: DatabaseService,
    private whatsappService: WhatsappService,
  ) {}

  /**
   * Check for stalled sessions every 60 seconds
   */
  @Interval(60000)
  async checkInactivity() {
    try {
      // Get sessions inactive for > 3 minutes with pending items
      const staleSessions =
        await this.databaseService.getStaleActiveSessions(3);

      if (staleSessions.length) {
        this.logger.log(`Found ${staleSessions.length} stale sessions`);
      }

      for (const session of staleSessions) {
        const senderId = session.senderId;
        const sessionId = session.id;

        this.logger.log(`Processing stale session: ${senderId}`);

        // Calculate reminder time (1 min from now)
        const remindAt = new Date(Date.now() + 60000);

        // Send WhatsApp in-chat reminder
        const reminderSent = await this.whatsappService.sendReminder(
          senderId,
          'Reminder to follow up with the customer',
          remindAt,
        );

        // Notify staff
        const staffNotified = await this.whatsappService.notifyStaff(
          senderId,
          'Please check this conversation and follow up',
        );

        // Mark as sent so we don't spam
        if (reminderSent || staffNotified) {
          await this.databaseService.markReminderSent(sessionId, true);
          this.logger.log(`Marked session ${sessionId} as reminded`);
        }
      }
    } catch (error) {
      this.logger.error('Error in inactivity loop:', error);
    }
  }
}
