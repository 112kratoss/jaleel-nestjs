import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';

@Injectable()
export class WhatsappService {
  private apiUrl: string;
  private actionsUrl: string;
  private authToken: string;
  private staffEmails: string[];

  constructor(private configService: ConfigService) {
    this.apiUrl = this.configService.get<string>('WA_API_URL') || 'https://wa-api.cloud/api/v1/messages';
    this.actionsUrl = this.configService.get<string>('WA_ACTIONS_URL') || 'https://wa-api.cloud/api/v1/conversation-actions';
    this.authToken = this.configService.get<string>('WA_AUTH_TOKEN') || '';

    const defaultEmails = this.configService.get<string>('STAFF_EMAILS') || 'admin@jaleel.com';
    this.staffEmails = defaultEmails.split(',').map(e => e.trim());
  }

  private getHeaders(): Record<string, string> {
    return {
      'Authorization': this.authToken,
      'Content-Type': 'application/json',
    };
  }

  /**
   * Send a text message to WhatsApp user
   */
  async sendMessage(to: string, text: string): Promise<boolean> {
    const payload = {
      to,
      type: 'text',
      text: {
        body: text,
      },
    };

    try {
      await axios.post(this.apiUrl, payload, {
        headers: this.getHeaders(),
        timeout: 30000,
      });
      return true;
    } catch (error: any) {
      console.error('Error sending text message:', error.message);
      console.error('WhatsApp API Response (Text):', JSON.stringify(error.response?.data, null, 2));
      return false;
    }
  }

  /**
   * Schedule a reminder for follow-up
   */
  async sendReminder(to: string, note: string, remindAt: Date): Promise<boolean> {
    // Ensure phone has + prefix
    const phoneNumber = to.startsWith('+') ? to : `+${to}`;

    const payload = {
      to: phoneNumber,
      action: 'reminder',
      data: {
        note,
        remind_at: remindAt.toISOString(),
      },
    };

    try {
      await axios.post(this.actionsUrl, payload, {
        headers: this.getHeaders(),
        timeout: 30000,
      });
      return true;
    } catch (error) {
      console.error('Error sending reminder:', error);
      return false;
    }
  }

  /**
   * Notify staff about a conversation that needs attention
   */
  async notifyStaff(
    to: string,
    note: string,
    staffEmails?: string[],
  ): Promise<boolean> {
    const phoneNumber = to.startsWith('+') ? to : `+${to}`;
    const emails = staffEmails || this.staffEmails;

    const payload = {
      to: phoneNumber,
      action: 'mention',
      data: {
        note,
        staff_emails: emails,
      },
    };

    try {
      await axios.post(this.actionsUrl, payload, {
        headers: this.getHeaders(),
        timeout: 30000,
      });
      return true;
    } catch (error) {
      console.error('Error notifying staff:', error);
      return false;
    }
  }

  /**
   * Send an interactive button message
   */
  async sendButtonMessage(
    to: string,
    bodyText: string,
    buttons: { id: string; title: string }[],
  ): Promise<boolean> {
    const phoneNumber = to.startsWith('+') ? to : `+${to}`;

    const buttonActions = buttons.map((btn) => ({
      type: 'reply',
      reply: {
        id: btn.id,
        title: btn.title,
      },
    }));

    const payload = {
      to: phoneNumber,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: {
          text: bodyText,
        },
        action: {
          buttons: buttonActions,
        },
      },
    };

    require('fs').writeFileSync('wa_payload_debug.json', JSON.stringify(payload, null, 2));

    try {
      await axios.post(this.apiUrl, payload, {
        headers: this.getHeaders(),
        timeout: 30000,
      });
      return true;
    } catch (error: any) {
      console.error('Error sending button message:', error.message);
      console.error('WhatsApp API Response:', JSON.stringify(error.response?.data, null, 2));
      console.error('Failed Payload:', JSON.stringify(payload, null, 2));
      return false;
    }
  }
}
