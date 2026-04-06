import { Injectable, Inject, Logger } from '@nestjs/common';
import { eq, and, lt, sql } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from './schema';
import { DRIZZLE } from './database.module';

// Type for transactional operations
type TransactionClient = Parameters<Parameters<PostgresJsDatabase<typeof schema>['transaction']>[0]>[0];

interface SessionData {
  id: string;
  senderId: string;
  customerName: string | null;
  customerCode: string | null;
  lastActivity: Date;
  isNew: boolean;
  needsReminder: boolean;
  reminderSent?: boolean;
}

interface DraftItemData {
  sessionId: string;
  siteCode?: string | null;
  customerCode?: string | null;
  userItem: string;
  articleCode?: string;
  articleName?: string;
  uom?: string;
  quantity?: number;
  price?: number;
  status: string;
  clarificationQuestion?: string;
  options?: any[];
}

@Injectable()
export class DatabaseService {
  private readonly logger = new Logger(DatabaseService.name);

  constructor(
    @Inject(DRIZZLE) private db: PostgresJsDatabase<typeof schema> | null,
  ) { }

  /**
   * FIX #3: Execute operations with session lock to prevent race conditions
   * This ensures only one request can modify a session's pending state at a time
   */
  async withSessionLock<T>(
    sessionId: string,
    operation: (
      tx: TransactionClient,
      session: schema.Session,
    ) => Promise<T>,
  ): Promise<T | null> {
    if (!this.db) {
      this.logger.warn('Database not connected, skipping lock');
      return null;
    }

    return this.db.transaction(async (tx) => {
      // Lock the session row with FOR UPDATE
      const sessions = await tx
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.id, sessionId))
        .for('update')
        .limit(1);

      if (!sessions.length) {
        this.logger.warn(`Session ${sessionId} not found for lock`);
        return null;
      }

      return operation(tx, sessions[0]);
    });
  }

  // ==================== SESSION MANAGEMENT ====================

  async getOrCreateSession(
    senderId: string,
    customerName?: string,
    customerCode?: string,
  ): Promise<SessionData> {
    if (!this.db) {
      return {
        id: 'mock-session',
        senderId,
        customerName: customerName || null,
        customerCode: customerCode || null,
        lastActivity: new Date(),
        isNew: true,
        needsReminder: false,
      };
    }

    const now = new Date();

    // Calculate 3 AM UAE (UTC+4) = 23:00 UTC previous day
    const todayResetUtc = new Date(now);
    todayResetUtc.setUTCHours(23, 0, 0, 0);

    const lastReset =
      now.getUTCHours() >= 23
        ? todayResetUtc
        : new Date(todayResetUtc.getTime() - 24 * 60 * 60 * 1000);

    // Check for existing session
    const existingSession = await this.db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.senderId, senderId))
      .limit(1);

    if (existingSession.length > 0) {
      const session = existingSession[0];
      const lastActivity = new Date(session.lastActivity!);
      const timeSinceActivity = now.getTime() - lastActivity.getTime();
      const sessionExpired = lastActivity < lastReset;

      // Update last activity
      await this.db
        .update(schema.sessions)
        .set({ lastActivity: now })
        .where(eq(schema.sessions.id, session.id));

      const needsReminder = timeSinceActivity >= 3 * 60 * 1000; // 3 minutes

      if (sessionExpired) {
        await this.clearDraft(session.id);

        // If customerCode provided, update it
        if (customerCode && customerCode !== session.customerCode) {
          await this.db.update(schema.sessions).set({ customerCode }).where(eq(schema.sessions.id, session.id));
        }

        return {
          id: session.id,
          senderId,
          customerName: session.customerName || customerName || null,
          customerCode: customerCode || session.customerCode || null,
          lastActivity: now,
          isNew: true,
          needsReminder: false,
        };
      }

      // Update customer code if provided and different
      if (customerCode && customerCode !== session.customerCode) {
        await this.db.update(schema.sessions).set({ customerCode }).where(eq(schema.sessions.id, session.id));
      }

      return {
        id: session.id,
        senderId,
        customerName: session.customerName || customerName || null,
        customerCode: customerCode || session.customerCode || null,
        lastActivity: now,
        isNew: false,
        needsReminder,
        reminderSent: session.reminderSent || false,
      };
    }

    // Create new session
    const newSession = await this.db
      .insert(schema.sessions)
      .values({
        senderId,
        customerName,
        customerCode,
        lastActivity: now,
      })
      .onConflictDoUpdate({
        target: schema.sessions.senderId,
        set: { lastActivity: now, customerCode: customerCode || undefined },
      })
      .returning();

    return {
      id: newSession[0].id,
      senderId,
      customerName: customerName || null,
      customerCode: customerCode || null,
      lastActivity: now,
      isNew: true,
      needsReminder: false,
    };
  }

  // ==================== DRAFT ORDERS ====================

  async addDraftItem(data: DraftItemData): Promise<string> {
    if (!this.db) return 'mock-item-id';

    const result = await this.db
      .insert(schema.draftOrders)
      .values({
        sessionId: data.sessionId,
        siteCode: data.siteCode || null,
        customerCode: data.customerCode || null,
        userItem: data.userItem,
        articleCode: data.articleCode,
        articleName: data.articleName,
        uom: data.uom,
        quantity: data.quantity?.toString(),
        price: data.price?.toString(),
        status: data.status,
        clarificationQuestion: data.clarificationQuestion,
        options: data.options ? JSON.stringify(data.options) : null,
      })
      .returning({ id: schema.draftOrders.id });

    return result[0].id;
  }

  async getDraftItems(sessionId: string): Promise<schema.DraftOrder[]> {
    if (!this.db) return [];

    return this.db
      .select()
      .from(schema.draftOrders)
      .where(eq(schema.draftOrders.sessionId, sessionId))
      .orderBy(schema.draftOrders.createdAt);
  }

  async getDraftItem(itemId: string): Promise<schema.DraftOrder | null> {
    if (!this.db) return null;

    const result = await this.db
      .select()
      .from(schema.draftOrders)
      .where(eq(schema.draftOrders.id, itemId))
      .limit(1);

    return result[0] || null;
  }

  async updateDraftItem(itemId: string, updates: Partial<schema.DraftOrder>): Promise<void> {
    if (!this.db) return;

    await this.db
      .update(schema.draftOrders)
      .set(updates)
      .where(eq(schema.draftOrders.id, itemId));
  }

  async deleteDraftItem(itemId: string): Promise<void> {
    if (!this.db) return;

    await this.db
      .delete(schema.draftOrders)
      .where(eq(schema.draftOrders.id, itemId));
  }

  async clearDraft(sessionId: string): Promise<void> {
    if (!this.db) return;

    await this.db
      .delete(schema.draftOrders)
      .where(eq(schema.draftOrders.sessionId, sessionId));
  }

  // ==================== PRODUCTS ====================

  async getProducts(): Promise<{ articleCode: string; description: string; uom: string; price: string }[]> {
    if (!this.db) {
      return [
        { articleCode: '3000602', description: 'Pomegranate (Anar Red) Yemen', uom: 'CAR', price: '31.00' },
        { articleCode: '3000084', description: 'Anar Egypt', uom: 'CAR', price: '28.00' },
      ];
    }

    const result = await this.db
      .select({
        articleCode: schema.masterData.articleCode,
        description: schema.masterData.description,
        uom: schema.masterData.uom,
        price: schema.masterData.price,
      })
      .from(schema.masterData);

    return result.map(r => ({
      articleCode: r.articleCode || '',
      description: r.description || '',
      uom: r.uom || '',
      price: r.price || '',
    }));
  }

  // ==================== PENDING SELECTION ====================

  async savePendingSelection(
    sessionId: string,
    draftItemId: string,
    userItem: string,
    quantity: number | null,
    options: any[],
    clarificationQuestion?: string,
    requestedUom?: string,
  ): Promise<void> {
    if (!this.db) return;

    // Look up the draft item to get site_code and customer_code
    const draftItem = await this.db
      .select({ siteCode: schema.draftOrders.siteCode, customerCode: schema.draftOrders.customerCode })
      .from(schema.draftOrders)
      .where(eq(schema.draftOrders.id, draftItemId))
      .limit(1);

    const pendingData = {
      draft_item_id: draftItemId,
      user_item: userItem,
      quantity,
      options,
      clarification_question: clarificationQuestion,
      requested_uom: requestedUom,
      site_code: draftItem[0]?.siteCode || null,
      customer_code: draftItem[0]?.customerCode || null,
    };

    await this.db
      .update(schema.sessions)
      .set({ pendingSelection: pendingData })
      .where(eq(schema.sessions.id, sessionId));
  }

  async getPendingSelection(sessionId: string, tx?: TransactionClient): Promise<any | null> {
    const db = tx || this.db;
    if (!db) return null;

    const result = await db
      .select({ pendingSelection: schema.sessions.pendingSelection })
      .from(schema.sessions)
      .where(eq(schema.sessions.id, sessionId))
      .limit(1);

    return result[0]?.pendingSelection || null;
  }

  async clearPendingSelection(sessionId: string, tx?: TransactionClient): Promise<void> {
    const db = tx || this.db;
    if (!db) return;

    await db
      .update(schema.sessions)
      .set({ pendingSelection: null })
      .where(eq(schema.sessions.id, sessionId));
  }

  /**
   * FIX #3: Atomic pending resolution with row-level locking
   * Processes skip/selection with proper concurrency control
   */
  async processPendingWithLock(
    sessionId: string,
    action: 'skip' | 'select',
    selectedNum?: number,
  ): Promise<{
    success: boolean;
    pending?: any;
    selected?: any;
    error?: string;
    requestedUom?: string | null;
  }> {
    if (!this.db) {
      return { success: false, error: 'Database not connected' };
    }

    return this.db.transaction(async (tx) => {
      // Lock session row
      const sessions = await tx
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.id, sessionId))
        .for('update')
        .limit(1);

      if (!sessions.length) {
        return { success: false, error: 'Session not found' };
      }

      const session = sessions[0];
      const pending = session.pendingSelection as any;

      if (!pending) {
        return { success: false, error: 'No pending selection' };
      }

      const dataSource = pending.clarification || pending;
      const draftItemId = dataSource.draft_item_id;

      if (action === 'skip') {
        // Delete the draft item
        if (draftItemId) {
          await tx
            .delete(schema.draftOrders)
            .where(eq(schema.draftOrders.id, draftItemId));
        }

        // Clear pending selection
        await tx
          .update(schema.sessions)
          .set({ pendingSelection: null })
          .where(eq(schema.sessions.id, sessionId));

        return { success: true, pending };
      }

      if (action === 'select' && selectedNum !== undefined) {
        const options = dataSource.options || [];
        const selected = options.find((opt: any) => opt.num === selectedNum);

        if (!selected) {
          return {
            success: false,
            error: `Invalid selection: ${selectedNum}`,
            pending,
          };
        }

        // Update draft item
        const currentQty = dataSource.quantity;
        await tx
          .update(schema.draftOrders)
          .set({
            articleCode: selected.code,
            articleName: selected.name,
            uom: selected.uom,
            price: selected.price,
            status: currentQty !== null ? 'MATCHED' : 'ASK_USER',
          })
          .where(eq(schema.draftOrders.id, draftItemId));

        // Clear pending selection
        await tx
          .update(schema.sessions)
          .set({ pendingSelection: null })
          .where(eq(schema.sessions.id, sessionId));

        return {
          success: true,
          pending,
          selected,
          requestedUom: dataSource.requested_uom
        };
      }

      return { success: false, error: 'Invalid action' };
    });
  }

  async savePendingClarification(
    sessionId: string,
    draftItemId: string,
    userItem: string,
    quantity: number | null,
    clarificationType: string,
    clarificationQuestion?: string,
  ): Promise<void> {
    if (!this.db) return;

    // Look up the draft item to get site_code and customer_code
    const draftItem = await this.db
      .select({ siteCode: schema.draftOrders.siteCode, customerCode: schema.draftOrders.customerCode })
      .from(schema.draftOrders)
      .where(eq(schema.draftOrders.id, draftItemId))
      .limit(1);

    const pendingData = {
      clarification: {
        draft_item_id: draftItemId,
        user_item: userItem,
        quantity,
        type: clarificationType,
        clarification_question: clarificationQuestion,
      },
      site_code: draftItem[0]?.siteCode || null,
      customer_code: draftItem[0]?.customerCode || null,
    };

    await this.db
      .update(schema.sessions)
      .set({ pendingSelection: pendingData })
      .where(eq(schema.sessions.id, sessionId));
  }

  // ==================== PENDING ITEMS QUEUE ====================

  async getPendingAskUserItems(sessionId: string): Promise<schema.DraftOrder[]> {
    if (!this.db) return [];

    return this.db
      .select()
      .from(schema.draftOrders)
      .where(
        and(
          eq(schema.draftOrders.sessionId, sessionId),
          eq(schema.draftOrders.status, 'ASK_USER'),
        ),
      )
      .orderBy(schema.draftOrders.createdAt);
  }

  async activateNextPendingItem(sessionId: string): Promise<any | null> {
    if (!this.db) return null;

    // Use transaction for atomicity
    return this.db.transaction(async (tx) => {
      // Lock session row
      const session = await tx
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.id, sessionId))
        .for('update')
        .limit(1);

      if (!session.length) return null;

      const currentSelection = session[0].pendingSelection;
      if (currentSelection) {
        return currentSelection;
      }

      // Find next ASK_USER item
      const nextItem = await tx
        .select()
        .from(schema.draftOrders)
        .where(
          and(
            eq(schema.draftOrders.sessionId, sessionId),
            eq(schema.draftOrders.status, 'ASK_USER'),
          ),
        )
        .orderBy(schema.draftOrders.createdAt)
        .limit(1);

      if (!nextItem.length) return null;

      const item = nextItem[0];
      const options = item.options ? (typeof item.options === 'string' ? JSON.parse(item.options) : item.options) : [];

      const pendingData: any = {
        draft_item_id: item.id,
        user_item: item.userItem,
        quantity: item.quantity ? parseFloat(item.quantity) : null,
        options,
        clarification_question: item.clarificationQuestion,
        requested_uom: item.uom,
        site_code: item.siteCode || null,
        customer_code: item.customerCode || null,
      };

      // Mark as quantity type if no options and no quantity
      if (!options.length && pendingData.quantity === null) {
        pendingData.type = 'quantity';
      }

      await tx
        .update(schema.sessions)
        .set({ pendingSelection: pendingData })
        .where(eq(schema.sessions.id, sessionId));

      return pendingData;
    });
  }

  /**
   * Activate next pending ASK_USER item for a specific site_code.
   * Used during per-site confirmation to only resolve items for the current site.
   */
  async activateNextPendingItemForSite(sessionId: string, siteCode: string): Promise<any | null> {
    if (!this.db) return null;

    return this.db.transaction(async (tx) => {
      // Lock session row
      const session = await tx
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.id, sessionId))
        .for('update')
        .limit(1);

      if (!session.length) return null;

      const currentSelection = session[0].pendingSelection;
      if (currentSelection) {
        return currentSelection;
      }

      // Find next ASK_USER item filtered by site_code
      let nextItem;
      if (siteCode === 'default') {
        nextItem = await tx
          .select()
          .from(schema.draftOrders)
          .where(
            sql`${schema.draftOrders.sessionId} = ${sessionId}
              AND ${schema.draftOrders.status} = 'ASK_USER'
              AND (${schema.draftOrders.siteCode} IS NULL OR ${schema.draftOrders.siteCode} = '')`
          )
          .orderBy(schema.draftOrders.createdAt)
          .limit(1);
      } else {
        nextItem = await tx
          .select()
          .from(schema.draftOrders)
          .where(
            and(
              eq(schema.draftOrders.sessionId, sessionId),
              eq(schema.draftOrders.status, 'ASK_USER'),
              eq(schema.draftOrders.siteCode, siteCode),
            ),
          )
          .orderBy(schema.draftOrders.createdAt)
          .limit(1);
      }

      if (!nextItem.length) return null;

      const item = nextItem[0];
      const options = item.options ? (typeof item.options === 'string' ? JSON.parse(item.options) : item.options) : [];

      const pendingData: any = {
        draft_item_id: item.id,
        user_item: item.userItem,
        quantity: item.quantity ? parseFloat(item.quantity) : null,
        options,
        clarification_question: item.clarificationQuestion,
        requested_uom: item.uom,
        site_code: item.siteCode || null,
        customer_code: item.customerCode || null,
      };

      if (!options.length && pendingData.quantity === null) {
        pendingData.type = 'quantity';
      }

      await tx
        .update(schema.sessions)
        .set({ pendingSelection: pendingData })
        .where(eq(schema.sessions.id, sessionId));

      return pendingData;
    });
  }

  // ==================== REMINDERS ====================

  async markHasPendingItems(sessionId: string, hasPending: boolean): Promise<void> {
    if (!this.db) return;

    await this.db
      .update(schema.sessions)
      .set({
        hasPendingItems: hasPending,
        reminderSent: false,
      })
      .where(eq(schema.sessions.id, sessionId));
  }

  async markReminderSent(sessionId: string, sent: boolean): Promise<void> {
    if (!this.db) return;

    await this.db
      .update(schema.sessions)
      .set({ reminderSent: sent })
      .where(eq(schema.sessions.id, sessionId));
  }

  async getStaleActiveSessions(timeoutMinutes: number): Promise<schema.Session[]> {
    if (!this.db) return [];

    const threshold = new Date(Date.now() - timeoutMinutes * 60 * 1000);

    return this.db
      .select()
      .from(schema.sessions)
      .where(
        and(
          lt(schema.sessions.lastActivity, threshold),
          eq(schema.sessions.hasPendingItems, true),
          eq(schema.sessions.reminderSent, false),
        ),
      );
  }

  // ==================== CONFIRMED ORDERS ====================

  /**
   * Get draft items grouped by site_code for per-site confirmation
   */
  async getDraftItemsGroupedBySite(sessionId: string): Promise<Record<string, {
    customerCode: string | null;
    items: schema.DraftOrder[];
  }>> {
    const items = await this.getDraftItems(sessionId);
    const groups: Record<string, { customerCode: string | null; items: schema.DraftOrder[] }> = {};

    for (const item of items) {
      const key = item.siteCode || 'default';
      if (!groups[key]) {
        groups[key] = { customerCode: item.customerCode || null, items: [] };
      }
      groups[key].items.push(item);
    }

    return groups;
  }

  /**
   * Clear draft items for a specific site only
   */
  async clearDraftBySite(sessionId: string, siteCode: string): Promise<void> {
    if (!this.db) return;

    if (siteCode === 'default') {
      // Clear items with no site_code
      await this.db.execute(
        sql`DELETE FROM draft_orders WHERE session_id = ${sessionId} AND (site_code IS NULL OR site_code = '')`
      );
    } else {
      await this.db
        .delete(schema.draftOrders)
        .where(
          and(
            eq(schema.draftOrders.sessionId, sessionId),
            eq(schema.draftOrders.siteCode, siteCode),
          ),
        );
    }
  }

  async saveConfirmedOrder(
    customerName: string,
    contactNumber: string,
    customerCode: string | null,
    siteCode: string | null,
    items: any[],
  ): Promise<boolean> {
    if (!this.db) {
      console.log('Mock: Would save confirmed order');
      return true;
    }

    const now = new Date();
    // FIX: Use UAE Timezone (Asia/Dubai)
    const dateStr = now.toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai' }); // dd/mm/yyyy
    const timeStr = now.toLocaleTimeString('en-GB', {
      hour12: false,
      timeZone: 'Asia/Dubai'
    });
    const timestampStr = `${dateStr} ${timeStr}`;

    for (const item of items) {
      await this.db.insert(schema.confirmedOrders).values({
        name: customerName || 'Unknown',
        contactNumber,
        date: dateStr,
        timestamp: timestampStr,
        customerCode: customerCode || null,
        siteCode: siteCode || null,
        articleCode: item.articleCode || '',
        articleName: item.articleName || '',
        uom: item.uom || '',
        quantity: item.quantity?.toString(),
        unit: item.uom || '',
        comments: item.userItem || '',
        price: item.price?.toString() || '',
        confidenceScore: item.confidenceScore?.toString() || '0',
      });
    }

    return true;
  }
}
