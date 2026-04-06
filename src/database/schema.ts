import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  numeric,
  jsonb,
} from 'drizzle-orm/pg-core';

// Sessions table - tracks user order sessions
export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  senderId: text('sender_id').notNull().unique(),
  customerName: text('customer_name'),
  lastActivity: timestamp('last_activity', { withTimezone: true }).defaultNow(),
  reminderSent: boolean('reminder_sent').default(false),
  hasPendingItems: boolean('has_pending_items').default(false),
  pendingSelection: jsonb('pending_selection'),
  customerCode: text('customer_code'),
});

// Draft orders table - items in progress
export const draftOrders = pgTable('draft_orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'cascade' }),
  siteCode: text('site_code'),
  customerCode: text('customer_code'),
  userItem: text('user_item'),
  articleCode: text('article_code'),
  articleName: text('article_name'),
  uom: text('uom'),
  quantity: numeric('quantity'),
  price: numeric('price'),
  status: text('status').default('draft'),
  clarificationQuestion: text('clarification_question'),
  options: jsonb('options'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
});

// Products table - master catalog
export const products = pgTable('products', {
  articleCode: text('article_code').primaryKey(),
  description: text('description'),
  uom: text('uom'),
  price: numeric('price'),
});

// Master data table - actual Supabase table with product catalog
export const masterData = pgTable('master_data', {
  articleCode: text('Article code').primaryKey(),
  description: text('Discription'), // Note: typo in original schema
  uom: text('Uom'),
  price: text('SP'),
});

// Confirmed orders table (matches actual Supabase schema - no id column)
export const confirmedOrders = pgTable('confirmed_orders', {
  name: text('Name'),
  contactNumber: text('Contact Number'),
  date: text('date'),
  timestamp: text('Timestamp'),
  articleCode: text('Article Code'),
  articleName: text('Article Name'),
  uom: text('UOM'),
  quantity: numeric('Quantity'),
  unit: text('unit'),
  comments: text('Comments'),
  price: text('Price'),
  confidenceScore: numeric('Confidence Score'),
  customerCode: text('customer_code'),
  siteCode: text('site_code'),
});

// Type exports
export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;
export type DraftOrder = typeof draftOrders.$inferSelect;
export type NewDraftOrder = typeof draftOrders.$inferInsert;
export type Product = typeof products.$inferSelect;
export type MasterDataProduct = typeof masterData.$inferSelect;
export type ConfirmedOrder = typeof confirmedOrders.$inferSelect;
