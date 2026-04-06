import { IsString, IsOptional, IsEnum } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export enum MediaType {
  TEXT = 'text',
  IMAGE = 'image',
  AUDIO = 'audio',
}

export enum MatchStatus {
  MATCHED = 'MATCHED',
  ASK_USER = 'ASK_USER',
  NOT_AVAILABLE = 'NOT_AVAILABLE',
}

export class WebhookPayloadDto {
  @ApiProperty({
    description: 'WhatsApp sender phone number (with country code)',
    example: '971551234567',
  })
  @IsString()
  sender_id: string;

  @ApiProperty({
    description: 'Message text from the user',
    example: '5kg tomatoes, 2 cartons mango',
  })
  @IsString()
  text: string;

  @ApiPropertyOptional({
    description: 'Type of media in the message',
    enum: MediaType,
    default: MediaType.TEXT,
  })
  @IsEnum(MediaType)
  @IsOptional()
  media_type?: MediaType = MediaType.TEXT;

  @ApiPropertyOptional({
    description: 'Customer name (if known)',
    example: 'Ahmed Hassan',
  })
  @IsString()
  @IsOptional()
  customer_name?: string;

  @ApiPropertyOptional({
    description: 'Customer code (if known)',
    example: '1065641',
  })
  @IsString()
  @IsOptional()
  customer_code?: string;
}

export class WebhookResponseDto {
  @ApiProperty({
    description: 'Processing status',
    enum: ['MATCHED', 'ASK_USER', 'NOT_AVAILABLE', 'not_product', 'confirmed', 'cancelled', 'awaiting_final_confirmation', 'no_items', 'item_selected', 'item_skipped'],
    example: 'ASK_USER',
  })
  status: string;

  @ApiPropertyOptional({
    description: 'Number of items processed',
    example: 2,
  })
  items_processed?: number;

  @ApiProperty({
    description: 'Whether a WhatsApp message was sent',
    example: true,
  })
  message_sent: boolean;

  @ApiPropertyOptional({
    description: 'Session ID for tracking',
    example: '8eba9241-e7c0-4726-9291-9d79275d2703',
  })
  session_id?: string;

  @ApiPropertyOptional({
    description: 'Number of items saved (on confirmation)',
    example: 3,
  })
  items_saved?: number;
}

export class HealthResponseDto {
  @ApiProperty({
    description: 'Health status',
    example: 'healthy',
  })
  status: string;

  @ApiProperty({
    description: 'Current server timestamp',
    example: '2026-02-03T12:00:00.000Z',
  })
  timestamp: string;
}

export class RootResponseDto {
  @ApiProperty({
    description: 'API name',
    example: 'Jaleel Order Processing API',
  })
  name: string;

  @ApiProperty({
    description: 'API version',
    example: '1.0.0',
  })
  version: string;

  @ApiProperty({
    description: 'Documentation URL',
    example: '/docs',
  })
  docs: string;
}

export interface ExtractedItem {
  rawText: string;
  itemName: string;
  quantity?: number;
  uom?: string;
  origin?: string;
  articleCode?: string;
}

export interface ExtractionResult {
  isProductMessage: boolean;
  items: ExtractedItem[];
  rawMessage?: string;
  // Site-level data from structured JSON payloads
  siteCode?: string;
  customerCode?: string;
  // FIX #4: Support extraction error state
  extractionError?: boolean;
  errorMessage?: string;
}

export interface MatchedProduct {
  userItem: string;
  articleCode?: string;
  articleName?: string;
  uom?: string;
  price?: string;
  quantity?: number;
  confidence: string;
  status: MatchStatus;
  clarificationQuestion?: string;
  multipleOptions?: ProductOption[];
  needsUomClarification?: boolean;
  needsQuantityClarification?: boolean;
}

export interface ProductOption {
  num: number;
  code: string;
  name: string;
  price: string;
  uom: string;
}

export enum IntentType {
  CONFIRMATION = 'CONFIRMATION', // yes, ok, sure, go ahead
  DONE = 'DONE', // done, ready, finish
  CANCEL = 'CANCEL', // no, cancel, stop
  SKIP = 'SKIP', // skip, next
  UNKNOWN = 'UNKNOWN', // anything else
}

export interface IntentResult {
  intent: IntentType;
  confidence: number;
}
