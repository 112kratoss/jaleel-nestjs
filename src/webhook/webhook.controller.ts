import { Controller, Post, Get, Body, HttpCode } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBody } from '@nestjs/swagger';
import { WebhookService } from './webhook.service';
import {
  WebhookPayloadDto,
  WebhookResponseDto,
  HealthResponseDto,
  RootResponseDto,
} from '../common/dto/webhook.dto';

@Controller()
export class WebhookController {
  constructor(private readonly webhookService: WebhookService) {}

  @Post('webhook')
  @HttpCode(200)
  @ApiTags('webhook')
  @ApiOperation({
    summary: 'Process WhatsApp message',
    description: `
Main endpoint for processing WhatsApp messages. Handles:

**Product Messages:**
- Extracts products using AI (Google Gemini)
- Matches to product catalog with fuzzy matching
- Returns variant options if multiple matches
- Saves to draft order

**Commands:**
- \`done\` / \`ready\` - Show order summary
- \`yes\` / \`confirm\` - Confirm order
- \`no\` / \`cancel\` - Cancel order
- \`skip\` - Skip current item selection
- Number (1, 2, 3...) - Select variant

**Examples:**
- "5kg tomatoes" → Extracts product, matches to catalog
- "mango" → Returns variant options (Kent Africa, Yemen, etc.)
- "1" → Selects first variant
- "done" → Shows order summary
- "yes" → Confirms order
    `,
  })
  @ApiBody({
    type: WebhookPayloadDto,
    examples: {
      product_order: {
        summary: 'Product Order',
        description: 'Order multiple products',
        value: {
          sender_id: '971551234567',
          text: '5kg tomatoes, 2 cartons mango',
          customer_name: 'Ahmed Hassan',
        },
      },
      single_product: {
        summary: 'Single Product',
        description: 'Order a single product',
        value: {
          sender_id: '971551234567',
          text: 'ginger',
        },
      },
      variant_selection: {
        summary: 'Variant Selection',
        description: 'Select a variant by number',
        value: {
          sender_id: '971551234567',
          text: '1',
        },
      },
      done_command: {
        summary: 'Done Command',
        description: 'Show order summary',
        value: {
          sender_id: '971551234567',
          text: 'done',
        },
      },
      confirm_order: {
        summary: 'Confirm Order',
        description: 'Confirm the order',
        value: {
          sender_id: '971551234567',
          text: 'yes',
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Message processed successfully',
    type: WebhookResponseDto,
    examples: {
      matched: {
        summary: 'Product Matched',
        value: {
          status: 'MATCHED',
          items_processed: 1,
          message_sent: true,
          session_id: '8eba9241-e7c0-4726-9291-9d79275d2703',
        },
      },
      ask_user: {
        summary: 'Needs User Input',
        value: {
          status: 'ASK_USER',
          items_processed: 1,
          message_sent: true,
          session_id: '8eba9241-e7c0-4726-9291-9d79275d2703',
        },
      },
      confirmed: {
        summary: 'Order Confirmed',
        value: {
          status: 'confirmed',
          message_sent: true,
          items_saved: 3,
        },
      },
      cancelled: {
        summary: 'Order Cancelled',
        value: {
          status: 'cancelled',
          message_sent: true,
        },
      },
    },
  })
  async processWebhook(@Body() payload: WebhookPayloadDto): Promise<WebhookResponseDto> {
    return this.webhookService.processWebhook(payload);
  }

  @Get('health')
  @ApiTags('health')
  @ApiOperation({
    summary: 'Health check',
    description: 'Returns server health status and current timestamp',
  })
  @ApiResponse({
    status: 200,
    description: 'Server is healthy',
    type: HealthResponseDto,
  })
  healthCheck(): HealthResponseDto {
    return {
      status: 'healthy',
      timestamp: new Date().toISOString(),
    };
  }

  @Get()
  @ApiTags('health')
  @ApiOperation({
    summary: 'API Info',
    description: 'Returns basic API information',
  })
  @ApiResponse({
    status: 200,
    description: 'API information',
    type: RootResponseDto,
  })
  root(): RootResponseDto {
    return {
      name: 'Jaleel Order Processing API',
      version: '1.0.0',
      docs: '/docs',
    };
  }
}
