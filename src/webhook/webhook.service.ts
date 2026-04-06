import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { MatcherService, normalizeUnit } from '../matcher/matcher.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import {
  WebhookPayloadDto,
  MatchedProduct,
  MatchStatus,
  IntentType,
} from '../common/dto/webhook.dto';

@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);

  constructor(
    private databaseService: DatabaseService,
    private matcherService: MatcherService,
    private whatsappService: WhatsappService,
  ) { }

  /**
   * Format matched items as a readable summary
   */
  private formatOrderSummary(items: MatchedProduct[]): string {
    const matched = items.filter((i) => i.status === MatchStatus.MATCHED);

    if (!matched.length) {
      return 'No items added yet.';
    }

    const lines = matched.map((item) => {
      const qty = item.quantity ?? '?';
      const uom = item.uom || '';
      return `✓ ${item.articleName} - ${qty} ${uom}`;
    });

    return lines.join('\n');
  }

  /**
   * Build a site header string from pending data (if site_code is available)
   */
  private buildSiteHeaderFromPending(pendingData: any): string {
    if (!pendingData?.site_code && !pendingData?.customer_code) return '';
    const parts: string[] = [];
    if (pendingData.site_code) parts.push(`Site ${pendingData.site_code}`);
    if (pendingData.customer_code) parts.push(`Customer ${pendingData.customer_code}`);
    return `📋 *${parts.join(' | ')}*\n\n`;
  }

  /**
   * Build the full message to send to WhatsApp
   */
  private buildResponseMessage(
    matchedItems: MatchedProduct[],
    isNewSession: boolean,
  ): string {
    const parts: string[] = [];

    const allMatched = matchedItems.every(
      (i) => i.status === MatchStatus.MATCHED,
    );
    const hasPending = matchedItems.some(
      (i) => i.status === MatchStatus.ASK_USER || i.status === MatchStatus.NOT_AVAILABLE,
    );

    const summary = this.formatOrderSummary(matchedItems);
    if (summary !== 'No items added yet.') {
      parts.push('📦 *Order Summary:*');
      parts.push(summary);
    }

    if (allMatched && matchedItems.length) {
      parts.push('\n✅ Ready to confirm? Reply *YES* to place the order.');
    } else if (hasPending) {
      parts.push('\nPlease provide the details above to continue.');
    }

    return parts.join('\n');
  }

  /**
   * Handle pending item resolution (Variant selection or Quantity/UOM clarification)
   */
  async handlePendingResolution(
    session: any,
    payload: WebhookPayloadDto,
    textLower: string,
  ): Promise<any | null> {
    const pending = await this.databaseService.getPendingSelection(session.id);
    if (!pending) return null;

    const senderId = payload.sender_id;

    // Normalize data access
    const dataSource = pending.clarification || pending;
    const draftItemId = dataSource.draft_item_id;
    const userItem = dataSource.user_item || '';
    const currentQty = dataSource.quantity;

    // FIX #3: Handle skip/remove intent or commands
    const intent = await this.matcherService.analyzeIntent(textLower);

    if (['skip', 'remove'].includes(textLower) || intent === IntentType.SKIP) {
      this.logger.debug(`Processing skip for session ${session.id}, item: ${userItem}`);

      // Use atomic operation with row-level locking
      const skipResult = await this.databaseService.processPendingWithLock(
        session.id,
        'skip',
      );

      if (!skipResult.success) {
        this.logger.warn(`Skip failed: ${skipResult.error}`);
        const message = '⚠️ Something went wrong. Please try again.';
        await this.whatsappService.sendMessage(senderId, message);
        return { status: 'skip_failed', message_sent: true };
      }

      // Check for next pending item
      const remainingItems = await this.databaseService.getPendingAskUserItems(
        session.id,
      );

      if (remainingItems.length) {
        const nextItem = remainingItems[0];
        const nextUserItem = nextItem.userItem || '';

        const nextExtraction =
          await this.matcherService.extractItems(nextUserItem);
        if (nextExtraction.items.length && !nextExtraction.extractionError) {
          const nextMatched = this.matcherService.matchItem(
            nextExtraction.items[0],
          );

          if (nextMatched.multipleOptions?.length) {
            await this.databaseService.savePendingSelection(
              session.id,
              nextItem.id,
              nextUserItem,
              nextItem.quantity ? parseFloat(nextItem.quantity) : null,
              nextMatched.multipleOptions,
              nextMatched.clarificationQuestion,
              nextItem.uom || undefined,
            );

            const siteHdr = nextItem.siteCode ? `📋 *Site ${nextItem.siteCode}${nextItem.customerCode ? ` | Customer ${nextItem.customerCode}` : ''}*\n\n` : '';
            const message = `${siteHdr}✓ Removed *${userItem}*\n\n📦 *Next item (${remainingItems.length} remaining):*\n${nextMatched.clarificationQuestion}`;
            await this.whatsappService.sendMessage(senderId, message);
            return { status: 'item_skipped_next_shown', message_sent: true };
          }
        }
      }

      const message = `✓ Removed *${userItem}*\n\n✅ All items selected!`;
      // Use interactive button
      await this.whatsappService.sendButtonMessage(senderId, message, [{ id: 'done', title: 'Done' }]);
      return { status: 'skipped_last_item', message_sent: true };
    }

    // Determine type of pending action
    const isQty = dataSource.type === 'quantity';
    const hasOptions = Boolean(dataSource.options?.length);

    // FIX #3: Handle Variant Selection (Strict Numeric) with atomic locking
    if (hasOptions && !isQty) {
      if (/^\d+$/.test(textLower)) {
        const selectedNum = parseInt(textLower, 10);
        const options = dataSource.options || [];

        if (selectedNum >= 1 && selectedNum <= options.length) {
          const selected = options.find(
            (opt: any) => opt.num === selectedNum,
          );

          if (selected) {
            this.logger.debug(
              `Processing selection ${selectedNum} for session ${session.id}`,
            );

            // Use atomic operation with row-level locking
            const selectResult =
              await this.databaseService.processPendingWithLock(
                session.id,
                'select',
                selectedNum,
              );

            if (!selectResult.success) {
              this.logger.warn(`Selection failed: ${selectResult.error}`);
              const message = '⚠️ Something went wrong. Please try again.';
              await this.whatsappService.sendMessage(senderId, message);
              return { status: 'selection_failed', message_sent: true };
            }

            // FIX: Smart UOM Validation
            // If user asked for "kg" but selected a "Carton", ask for confirmation
            // Unless the quantity is null (user just said "mango"), then we accept it.
            if (currentQty !== null && options && options.length > 0) {
              // Extract original UOM request if stored or try to infer from user_item text if needed
              // Use the stored requested UOM extracted from the atomic `processPendingWithLock` operation
              const requestedUom = selectResult.requestedUom || null;
              const selectedUom = selected.uom || '';

              // Check for ANY UOM mismatch between what user requested and what they selected
              const normalizedReq = normalizeUnit(requestedUom || undefined)?.toLowerCase() || '';
              const normalizedSel = normalizeUnit(selectedUom || undefined)?.toLowerCase() || '';

              this.logger.debug(`[UOM Check] requestedUom: ${requestedUom}, normalizedReq: ${normalizedReq}, selectedUom: ${selectedUom}, normalizedSel: ${normalizedSel}`);

              // Trigger mismatch if both UOMs exist but don't match
              if (normalizedReq && normalizedSel && normalizedReq !== normalizedSel && requestedUom) {
                // UOM Mismatch Detected
                const msg = `⚠️ *Unit Check*\n\nYou asked for *${currentQty} ${requestedUom}*, but this item is sold in *${selectedUom}*.\n\nDo you want *${currentQty} ${selectedUom}*? (Reply YES or new quantity)`;

                // Reuse UOM clarification flow
                await this.databaseService.savePendingClarification(
                  session.id,
                  draftItemId,
                  selected.name, // update name
                  currentQty, // keep qty
                  'quantity', // use quantity flow to allow easy "5 kg" or "5 cartons" reply
                  msg
                );

                // Update the draft item with the selected article first so we don't lose the selection
                await this.databaseService.updateDraftItem(draftItemId, {
                  articleCode: selected.code,
                  articleName: selected.name,
                  price: selected.price, // Drizzle numeric = string
                  uom: selected.uom, // Update to selected UOM/Article temporarily
                  status: 'ASK_USER'
                });

                await this.whatsappService.sendMessage(senderId, msg);
                return { status: 'uom_mismatch_check', message_sent: true };
              }
            }

            // Ask for quantity if missing
            if (currentQty === null) {
              const msg = `🛒 *${selected.name}*: How much do you need? (e.g., '1', '5 kg', '2 boxes')`;
              await this.databaseService.savePendingClarification(
                session.id,
                draftItemId,
                selected.name,
                null,
                'quantity',
                msg
              );
              await this.whatsappService.sendMessage(
                senderId,
                `✓ Selected: ${selected.name}\n\n❓ ${msg}`,
              );
              return { status: 'asking_quantity', message_sent: true };
            }

            // Check for next pending item — prefer same site
            const currentSiteCode = dataSource.site_code;
            let nextPending: any = null;
            if (currentSiteCode) {
              nextPending = await this.databaseService.activateNextPendingItemForSite(session.id, currentSiteCode);
            }
            if (!nextPending) {
              nextPending = await this.databaseService.activateNextPendingItem(session.id);
            }

            const qty = currentQty;
            const qtyText = qty ? `${Math.floor(qty)}x ` : '';
            const uom = selected.uom || '';
            let msg = `✓ Added ${qtyText}${selected.name} (${uom})`;

            if (nextPending) {
              const siteHdr = this.buildSiteHeaderFromPending(nextPending);
              msg += `\n\n${siteHdr}📦 *Next item to check:*\n${nextPending.clarification_question}`;
              await this.whatsappService.sendMessage(senderId, msg);
              return { status: 'item_selected_next_shown', message_sent: true };
            }

            msg += '\n✅ All items selected!';
            // Use interactive button
            await this.whatsappService.sendButtonMessage(senderId, msg, [{ id: 'done', title: 'Done' }]);
            return { status: 'item_selected', message_sent: true };
          }
        } else {
          const message = `❌ Invalid number. Please choose 1-${options.length}`;
          await this.whatsappService.sendMessage(senderId, message);
          return { status: 'invalid_selection', message_sent: true };
        }
      } else {
        // FIX #2: Handle "cancel order" - explicit full cancel even with pending selection
        if (textLower === 'cancel order') {
          await this.databaseService.clearDraft(session.id);
          await this.databaseService.clearPendingSelection(session.id);
          await this.databaseService.markHasPendingItems(session.id, false);

          this.logger.log(
            `Order cancelled during variant selection for sender ${senderId}`,
          );

          const message =
            '❌ Order cancelled. You can start a new order anytime!';
          await this.whatsappService.sendMessage(senderId, message);
          return { status: 'cancelled', message_sent: true };
        }

        // FIX #2: Handle "no" / IntentType.CANCEL specially during pending selection
        if (['no', 'cancel'].includes(textLower) || intent === IntentType.CANCEL) {
          const message =
            `❓ *What would you like to do?*\n\n` +
            `• Type *SKIP* to skip this item and continue\n` +
            `• Type *CANCEL ORDER* to cancel your entire order`;
          await this.whatsappService.sendMessage(senderId, message);
          return { status: 'clarify_cancel', message_sent: true };
        }

        // Check if it's a new product (interleaved input)
        const extraction = await this.matcherService.extractItems(payload.text);
        if (
          extraction.isProductMessage &&
          extraction.items.length &&
          !extraction.extractionError
        ) {
          return null; // Let it fall through to main logic
        }

        const message =
          "⚠️ *Please reply with the number of your choice (e.g., 1).*\n\nOr type *SKIP* to remove this item.";
        await this.whatsappService.sendMessage(senderId, message);
        return { status: 'invalid_input_blocked', message_sent: true };
      }
    }

    // Handle Quantity/UOM Clarification
    const uomKeywords = [
      'kg', 'g', 'gm', 'gram', 'grams', 'pcs', 'pieces', 'piece',
      'carton', 'car', 'box', 'boxes', 'ctn', 'dozen', 'doz',
    ];

    const responseText = textLower.trim();

    // FIX: When in QUANTITY clarification mode, prioritize quantity parsing FIRST
    // This prevents "1" from being misinterpreted as an intent or product
    if (isQty) {
      // First check for explicit flow keywords that should abort
      const abortKeywords = ['cancel', 'cancel order', 'skip', 'remove'];
      if (abortKeywords.includes(responseText)) {
        // Let main logic handle these - but skip/remove already handled above
        return null;
      }

      // Parse quantity from user response
      const { qty: detectedQty, uom: detectedUom } =
        this.matcherService.parseNaturalLanguageQuantity(responseText);

      let finalQty = detectedQty ?? currentQty;
      let finalUom = detectedUom;

      // Check for UOM keywords in response
      if (!finalUom) {
        for (const u of uomKeywords) {
          if (responseText.includes(u)) {
            finalUom = u;
            break;
          }
        }
      }

      // Handle "yes" or affirmative responses - accept the current quantity and keep existing UOM
      if (['yes', 'ok', 'confirm', 'yh', 'yeah', 'yep'].includes(responseText)) {
        finalQty = currentQty; // Use the quantity from pending
        finalUom = null; // Don't overwrite UOM - keep the one already on the draft item
      }

      // If we have a valid quantity, update the item
      if (finalQty !== null) {
        const updates: any = {
          quantity: finalQty?.toString(),
          status: 'MATCHED',
        };
        if (finalUom) {
          updates.uom = normalizeUnit(finalUom);
        }

        await this.databaseService.updateDraftItem(draftItemId, updates);
        await this.databaseService.clearPendingSelection(session.id);

        const updatedItem = await this.databaseService.getDraftItem(draftItemId);
        if (updatedItem) {
          const msgName = updatedItem.articleName || userItem;
          const msgUom = updatedItem.uom || '';
          let message = `✓ Added ${finalQty}x ${msgName} (${msgUom})`;

          // Prefer same site for next question
          const currentSiteCode = dataSource.site_code;
          let nextPending: any = null;
          if (currentSiteCode) {
            nextPending = await this.databaseService.activateNextPendingItemForSite(session.id, currentSiteCode);
          }
          if (!nextPending) {
            nextPending = await this.databaseService.activateNextPendingItem(session.id);
          }
          if (nextPending) {
            const siteHdr = this.buildSiteHeaderFromPending(nextPending);
            message += `\n\n${siteHdr}📦 *Next item to check:*\n${nextPending.clarification_question}`;
            await this.whatsappService.sendMessage(senderId, message);
            return { status: 'item_clarified_next_shown', message_sent: true };
          }

          message += '\n✅ All items selected!';
          // Use interactive button
          await this.whatsappService.sendButtonMessage(senderId, message, [{ id: 'done', title: 'Done' }]);
        }

        return { status: 'item_clarified', message_sent: true };
      }

      // If we couldn't parse quantity, ask again
      const message = `❓ Please enter a quantity (e.g., "5" or "2 kg")`;
      await this.whatsappService.sendMessage(senderId, message);
      return { status: 'quantity_retry', message_sent: true };
    }

    // For NON-quantity pending types, check intents and product messages
    // FIX: Check if this is a confirmation/done/cancel keyword - let it fall through
    if (intent === IntentType.CONFIRMATION || intent === IntentType.DONE || intent === IntentType.CANCEL) {
      return null; // Let main logic handle these intents
    }

    // Legacy hardcoded checks (fallback)
    const flowKeywords = [
      'yes', 'confirm', 'ok', 'done', 'ready', 'no', 'cancel', 'cancel order',
    ];
    if (flowKeywords.includes(responseText)) {
      return null; // Let main logic handle these
    }

    // FIX: Check if this is a new product message before treating it as quantity
    const productCheck = await this.matcherService.extractItems(payload.text);
    if (
      productCheck.isProductMessage &&
      productCheck.items.length &&
      !productCheck.extractionError
    ) {
      return null;
    }

    return null;
  }

  /**
   * Helper to group draft items by site_code
   */
  private groupBySite(items: any[]): Record<string, { customerCode: string | null; items: any[] }> {
    const groups: Record<string, { customerCode: string | null; items: any[] }> = {};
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
   * Build site-grouped order summary for the DONE handler
   */
  private buildSiteGroupedSummary(siteGroups: Record<string, { customerCode: string | null; items: any[] }>): string {
    const siteKeys = Object.keys(siteGroups);
    const summaryLines: string[] = [];

    for (const siteCode of siteKeys) {
      const group = siteGroups[siteCode];
      const siteLabel = siteCode === 'default' ? 'General Order' : `Site ${siteCode}`;
      const customerLabel = group.customerCode ? ` (Customer ${group.customerCode})` : '';

      summaryLines.push(`📋 *${siteLabel}${customerLabel} — ${group.items.length} items:*`);
      for (const item of group.items) {
        const articleName = item.articleName || item.userItem || 'Unknown item';
        const qty = item.quantity ?? '?';
        const uom = item.uom || '';
        summaryLines.push(`• ${articleName} - ${qty} ${uom}`);
      }
      summaryLines.push(''); // blank line between groups
    }

    return summaryLines.join('\n').trim();
  }

  /**
   * Main webhook processing
   */
  async processWebhook(payload: WebhookPayloadDto): Promise<any> {
    // Get or create session
    const session = await this.databaseService.getOrCreateSession(
      payload.sender_id,
      payload.customer_name,
      payload.customer_code,
    );

    // Reset reminder flag
    if (session.reminderSent) {
      await this.databaseService.markReminderSent(session.id, false);
    }

    // ──── STEP 1: Check pending resolution FIRST (before AI extraction) ────
    // Simple replies like "1", "yes", "skip" don't need Gemini AI.
    // This avoids unnecessary latency and prevents failures when AI is unavailable.
    const textLower = payload.text.toLowerCase().trim();
    const pendingRes = await this.handlePendingResolution(
      session,
      payload,
      textLower,
    );
    if (pendingRes) return pendingRes;

    // ──── STEP 2: Extract items from user message ────
    const extraction = await this.matcherService.extractItems(payload.text);

    // Handle extraction errors - don't silently fail
    if (extraction.extractionError) {
      this.logger.error(
        `AI extraction failed for sender ${payload.sender_id}: ${extraction.errorMessage}`,
      );

      const message =
        "⚠️ I'm having trouble processing your message right now. " +
        'Please try again in a moment, or rephrase your order.\n\n' +
        'Example: "5kg tomatoes, 2 cartons mango"';
      await this.whatsappService.sendMessage(payload.sender_id, message);

      return {
        status: 'extraction_error',
        message_sent: true,
        error: extraction.errorMessage,
      };
    }

    // Handle non-product messages
    if (!extraction.isProductMessage) {
      const intent = await this.matcherService.analyzeIntent(textLower);

      // Check for order summary request (DONE Intent)
      if (['done', 'ready', 'show order', "that's all"].includes(textLower) || intent === IntentType.DONE) {
        const pending = await this.databaseService.getPendingSelection(
          session.id,
        );
        if (pending) {
          const message =
            "⚠️ *Please complete your selection first!*\n\n" +
            `You still need to choose a variant for: *${pending.user_item || 'an item'}*\n\n` +
            'Reply with a number from the options above.';
          await this.whatsappService.sendMessage(payload.sender_id, message);
          return { status: 'pending_selection', message_sent: true };
        }

        const draftItems = await this.databaseService.getDraftItems(session.id);

        if (draftItems.length) {
          // Group items by site_code for per-site display
          const siteGroups = this.groupBySite(draftItems);
          const siteKeys = Object.keys(siteGroups);

          // Show ONLY the first site
          const firstSiteCode = siteKeys[0];
          const firstGroup = siteGroups[firstSiteCode];
          const siteLabel = firstSiteCode === 'default' ? 'Order' : `Site ${firstSiteCode}`;
          const customerLabel = firstGroup.customerCode ? ` (Customer ${firstGroup.customerCode})` : '';

          const summaryLines: string[] = [
            `📋 *${siteLabel}${customerLabel} — ${firstGroup.items.length} items:*`,
          ];
          for (const item of firstGroup.items) {
            const articleName = item.articleName || item.userItem || 'Unknown';
            const qty = item.quantity ?? '?';
            const uom = item.uom || '';
            const status = item.status === 'MATCHED' ? '✓' : item.status === 'NOT_AVAILABLE' ? '✗' : '❓';
            summaryLines.push(`${status} ${articleName} - ${qty} ${uom}`);
          }

          // Mention remaining sites if any
          if (siteKeys.length > 1) {
            summaryLines.push('');
            summaryLines.push(`_+ ${siteKeys.length - 1} more site(s) to confirm after this one_`);
          }

          const summary = summaryLines.join('\n');

          // Button Configuration
          const buttons = [
            { id: 'confirm', title: 'Confirm' },
            { id: 'cancel', title: 'Cancel' },
            { id: 'add_more', title: 'Add more' }
          ];

          // Check for length limit (WhatsApp Interactive Message Body Limit ~1024 chars)
          if (summary.length > 1000) {
            // Send summary as text first
            await this.whatsappService.sendMessage(payload.sender_id, summary);

            // 1s Delay as requested
            await new Promise(r => setTimeout(r, 1000));

            // Send buttons with short prompt
            await this.whatsappService.sendButtonMessage(
              payload.sender_id,
              "Please select an option to proceed:",
              buttons
            );
          } else {
            // Send combined summary + buttons
            await this.whatsappService.sendButtonMessage(payload.sender_id, summary, buttons);
          }

          return { status: 'awaiting_final_confirmation', message_sent: true };
        } else {
          const message =
            'Your order is empty. Please add some items first! 🛒';
          await this.whatsappService.sendMessage(payload.sender_id, message);
          return { status: 'no_items', message_sent: true };
        }
      }

      // Handle "Add more" explicit command
      if (textLower === 'add more' || textLower === 'add') {
        const message = 'Okay! Just type the name of the product you want to add.';
        await this.whatsappService.sendMessage(payload.sender_id, message);
        return { status: 'add_more_prompt', message_sent: true };
      }

      // Handle YES/CONFIRM (Smart Intent) — Per-Site Confirmation
      if (['yes', 'confirm', 'ok'].includes(textLower) || intent === IntentType.CONFIRMATION) {
        const draftItems = await this.databaseService.getDraftItems(session.id);

        if (draftItems.length) {
          // ──── Per-Site Confirmation ────
          // Group items by site_code and process the FIRST site
          const siteGroups = this.groupBySite(draftItems);
          const siteKeys = Object.keys(siteGroups);
          const currentSiteCode = siteKeys[0];
          const currentGroup = siteGroups[currentSiteCode];
          const siteLabel = currentSiteCode === 'default' ? 'your order' : `Site ${currentSiteCode}`;

          // Check if the current site has ASK_USER items
          const incompleteItems = currentGroup.items.filter(
            (item: any) => item.status === 'ASK_USER',
          );

          if (incompleteItems.length > 0) {
            // Activate the next pending item FOR THIS SITE ONLY
            const pendingItem = await this.databaseService.activateNextPendingItemForSite(
              session.id,
              currentSiteCode,
            );

            if (pendingItem) {
              const question = pendingItem.clarification_question || pendingItem.clarification?.clarification_question;
              const siteHeader = `📋 *Processing ${siteLabel}*\n\n`;
              const message = question
                ? `${siteHeader}❓ *Clarification needed:*\n${question}`
                : `${siteHeader}Please provide details for: *${pendingItem.user_item}*`;

              await this.whatsappService.sendMessage(payload.sender_id, message);
              return {
                status: 'site_pending_resolution',
                message_sent: true,
                site: currentSiteCode,
                pending_count: incompleteItems.length,
              };
            }
          }

          // Current site is fully resolved — confirm it
          await this.databaseService.saveConfirmedOrder(
            session.customerName || '',
            payload.sender_id,
            currentGroup.customerCode || session.customerCode || null,
            currentSiteCode === 'default' ? null : currentSiteCode,
            currentGroup.items.map((item: any) => ({
              articleCode: item.articleCode,
              articleName: item.articleName,
              uom: item.uom,
              quantity: item.quantity ? parseFloat(item.quantity) : null,
              price: item.price,
              userItem: item.userItem,
            })),
          );

          // Clear only this site's items from the draft
          await this.databaseService.clearDraftBySite(session.id, currentSiteCode);

          this.logger.log(
            `Order confirmed for ${siteLabel}: ${currentGroup.items.length} items for sender ${payload.sender_id}`,
          );

          // Check if there are remaining site groups
          const remainingSiteKeys = siteKeys.slice(1);
          if (remainingSiteKeys.length > 0) {
            const nextSiteCode = remainingSiteKeys[0];
            const nextGroup = siteGroups[nextSiteCode];
            const nextSiteLabel = nextSiteCode === 'default' ? 'General Order' : `Site ${nextSiteCode}`;
            const nextCustomerLabel = nextGroup.customerCode ? ` (Customer ${nextGroup.customerCode})` : '';

            // Check if next site has ASK_USER items
            const nextIncomplete = nextGroup.items.filter((item: any) => item.status === 'ASK_USER');

            // Send brief confirmation first
            const confirmMsg = `✅ *${siteLabel} confirmed!* (${currentGroup.items.length} items)\n\n_Processing ${nextSiteLabel}${nextCustomerLabel} next..._`;
            await this.whatsappService.sendMessage(payload.sender_id, confirmMsg);
            await new Promise(r => setTimeout(r, 1000));

            if (nextIncomplete.length > 0) {
              // Next site has pending questions — ask clarification FIRST, don't show confirm yet
              const pendingItem = await this.databaseService.activateNextPendingItemForSite(
                session.id,
                nextSiteCode,
              );

              if (pendingItem) {
                const question = pendingItem.clarification_question || pendingItem.clarification?.clarification_question;
                const siteHeader = this.buildSiteHeaderFromPending(pendingItem);
                if (question) {
                  const message = `${siteHeader}❓ *Clarification needed:*\n${question}`;
                  await this.whatsappService.sendMessage(payload.sender_id, message);
                }
              }

              return {
                status: 'site_confirmed_next_has_questions',
                message_sent: true,
                confirmed_site: currentSiteCode,
                items_saved: currentGroup.items.length,
                remaining_sites: remainingSiteKeys.length,
                next_site_pending: nextIncomplete.length,
              };
            }

            // Next site is ready (no ASK_USER) — show its summary with confirm buttons
            const nextSummaryLines: string[] = [
              `📋 *${nextSiteLabel}${nextCustomerLabel} — ${nextGroup.items.length} items:*`,
            ];
            for (const item of nextGroup.items) {
              const articleName = item.articleName || item.userItem || 'Unknown';
              const qty = item.quantity ?? '?';
              const uom = item.uom || '';
              const status = item.status === 'MATCHED' ? '✓' : item.status === 'NOT_AVAILABLE' ? '✗' : '❓';
              nextSummaryLines.push(`${status} ${articleName} - ${qty} ${uom}`);
            }

            // Mention remaining sites if any more after this one
            if (remainingSiteKeys.length > 1) {
              nextSummaryLines.push('');
              nextSummaryLines.push(`_+ ${remainingSiteKeys.length - 1} more site(s) to confirm after this one_`);
            }

            const nextSummary = nextSummaryLines.join('\n');

            const buttons = [
              { id: 'confirm', title: 'Confirm' },
              { id: 'cancel', title: 'Cancel' },
            ];

            if (nextSummary.length > 1000) {
              await this.whatsappService.sendMessage(payload.sender_id, nextSummary);
              await new Promise(r => setTimeout(r, 1000));
              await this.whatsappService.sendButtonMessage(
                payload.sender_id,
                'Confirm this site order?',
                buttons,
              );
            } else {
              await this.whatsappService.sendButtonMessage(payload.sender_id, nextSummary, buttons);
            }

            return {
              status: 'site_confirmed_next_pending',
              message_sent: true,
              confirmed_site: currentSiteCode,
              items_saved: currentGroup.items.length,
              remaining_sites: remainingSiteKeys.length,
            };
          }

          // All sites confirmed
          const message =
            "✅ *Order Confirmed!*\n\nThanks for confirming. Please contact JFP executive for any query. Happy to help!";
          await this.whatsappService.sendMessage(payload.sender_id, message);
          await this.databaseService.markHasPendingItems(session.id, false);

          return {
            status: 'confirmed',
            message_sent: true,
            items_saved: currentGroup.items.length,
          };
        }
      }

      // FIX #2: Handle NO/CANCEL - this cancels the ENTIRE order, not just current item
      if (['no', 'cancel'].includes(textLower) || intent === IntentType.CANCEL) {
        // First check if there's a pending selection
        const pending = await this.databaseService.getPendingSelection(
          session.id,
        );

        // If user has pending selection, ask for clarification
        if (pending) {
          const message =
            `❓ *What would you like to do?*\n\n` +
            `• Type *SKIP* to skip this item and continue\n` +
            `• Type *CANCEL ORDER* to cancel your entire order`;
          await this.whatsappService.sendMessage(payload.sender_id, message);
          return { status: 'clarify_cancel', message_sent: true };
        }

        // No pending selection - cancel the order
        const draftItems = await this.databaseService.getDraftItems(session.id);
        if (draftItems.length) {
          await this.databaseService.clearDraft(session.id);
          await this.databaseService.clearPendingSelection(session.id);
          await this.databaseService.markHasPendingItems(session.id, false);

          this.logger.log(`Order cancelled for sender ${payload.sender_id}`);

          const message =
            '❌ Order cancelled. You can start a new order anytime!';
          await this.whatsappService.sendMessage(payload.sender_id, message);
          return { status: 'cancelled', message_sent: true };
        }
      }

      // Handle explicit "cancel order" command
      if (textLower === 'cancel order') {
        const draftItems = await this.databaseService.getDraftItems(session.id);
        await this.databaseService.clearDraft(session.id);
        await this.databaseService.clearPendingSelection(session.id);
        await this.databaseService.markHasPendingItems(session.id, false);

        this.logger.log(
          `Order explicitly cancelled for sender ${payload.sender_id}`,
        );

        const message = '❌ Order cancelled. You can start a new order anytime!';
        await this.whatsappService.sendMessage(payload.sender_id, message);
        return {
          status: 'cancelled',
          message_sent: true,
          items_cleared: draftItems.length,
        };
      }

      // Sticky Confirmation Check
      // If we have a valid draft that just needs confirmation, don't let the user get lost.
      const draftItems = await this.databaseService.getDraftItems(session.id);
      if (draftItems.length > 0) {
        const allReady = draftItems.every((i) => i.status !== 'ASK_USER');
        if (allReady) {
          const message =
            `⚠️ *You have an order ready to go!*\n\n` +
            `Please reply *YES* (or "ok", "yh") to place it.\n` +
            `Or reply *CANCEL* to stop.`;
          await this.whatsappService.sendMessage(payload.sender_id, message);
          return { status: 'sticky_confirmation_prompt', message_sent: true };
        }
      }

      // Default conversation response
      const message =
        'I can help you place an order. Just tell me what products you need! 🛒';
      await this.whatsappService.sendMessage(payload.sender_id, message);
      return { status: 'not_product', message_sent: true };
    }

    // Match extracted items to catalog
    const matchedItems = this.matcherService.matchItems(extraction.items);

    // Save to draft order
    for (const item of matchedItems) {
      const itemId = await this.databaseService.addDraftItem({
        sessionId: session.id,
        siteCode: extraction.siteCode || null,
        customerCode: extraction.customerCode || payload.customer_code || null,
        userItem: item.userItem,
        articleCode: item.articleCode,
        articleName: item.articleName,
        uom: item.uom,
        quantity: item.quantity,
        price: item.price ? parseFloat(item.price) : undefined,
        status: item.status,
        clarificationQuestion: item.clarificationQuestion,
        options: item.multipleOptions,
      });

      // Save pending clarification/selection if needed
      // IMPORTANT: Only save if there's no existing pending selection.
      // If there IS one, the item is already saved as ASK_USER in draft_orders,
      // and activateNextPendingItem will pick it up when the current one is resolved.
      const existingPending = await this.databaseService.getPendingSelection(session.id);
      if (!existingPending) {
        if (item.needsUomClarification) {
          await this.databaseService.savePendingClarification(
            session.id,
            itemId,
            item.userItem,
            item.quantity ?? 1,
            'uom',
            item.clarificationQuestion
          );
        } else if (item.needsQuantityClarification) {
          await this.databaseService.savePendingClarification(
            session.id,
            itemId,
            item.userItem,
            null,
            'quantity',
            item.clarificationQuestion
          );
        } else if (item.multipleOptions?.length) {
          // Explicitly save pending selection for multi-option items
          await this.databaseService.savePendingSelection(
            session.id,
            itemId,
            item.userItem,
            item.quantity ?? null,
            item.multipleOptions,
            item.clarificationQuestion,
            item.uom || undefined,
          );
        }
      }
    }

    // Mark session as having pending items
    await this.databaseService.markHasPendingItems(session.id, true);

    // Determine overall status
    const allMatched = matchedItems.every(
      (i) => i.status === MatchStatus.MATCHED,
    );
    const overallStatus = allMatched ? MatchStatus.MATCHED : MatchStatus.ASK_USER;

    // Activate next pending item — prefer the earliest site with ASK_USER items
    // This ensures questions from site 1 are fully resolved before site 2 starts
    let activePending: any = null;
    const allDraftItems = await this.databaseService.getDraftItems(session.id);
    const askUserItems = allDraftItems.filter((d: any) => d.status === 'ASK_USER');
    if (askUserItems.length > 0) {
      // Find the earliest site (by createdAt of first ASK_USER item)
      const earliestSite = askUserItems[0].siteCode;
      if (earliestSite) {
        activePending = await this.databaseService.activateNextPendingItemForSite(session.id, earliestSite);
      }
    }
    if (!activePending) {
      activePending = await this.databaseService.activateNextPendingItem(session.id);
    }

    this.logger.debug(`activePending: ${activePending ? 'found' : 'null'}, items: ${matchedItems.length}, statuses: ${matchedItems.map(i => i.status).join(',')}`);

    let messageSent = false;

    // Build site header if available (from structured JSON payloads)
    let siteHeader = '';
    if (extraction.siteCode || extraction.customerCode) {
      const parts: string[] = [];
      if (extraction.siteCode) parts.push(`Site ${extraction.siteCode}`);
      if (extraction.customerCode) parts.push(`Customer ${extraction.customerCode}`);
      siteHeader = `📋 *${parts.join(' | ')}*\n\n`;
    }

    if (activePending) {
      const pendingSiteCode = activePending.site_code;
      const extractionSiteCode = extraction.siteCode;

      // If the pending question is from a DIFFERENT site, show brief ack + other site's question
      if (pendingSiteCode && extractionSiteCode && pendingSiteCode !== extractionSiteCode) {
        const matchedCount = matchedItems.filter(i => i.status === MatchStatus.MATCHED).length;
        const totalCount = matchedItems.length;
        const pendingSiteHeader = this.buildSiteHeaderFromPending(activePending);
        const question = activePending.clarification_question || activePending.clarification?.clarification_question;

        let message = `✅ *Received ${totalCount} items for Site ${extractionSiteCode}* (${matchedCount} matched)\n_This site will be processed after the current one._\n\n`;
        message += pendingSiteHeader;
        if (question) {
          message += `❓ *Clarification needed:*\n${question}`;
        }

        messageSent = await this.whatsappService.sendMessage(
          payload.sender_id,
          message,
        );
      } else {
        // Same site or no site — show full order summary + question
        let responseMessage = this.buildResponseMessage(
          matchedItems,
          session.isNew,
        );

        const question = activePending.clarification_question || activePending.clarification?.clarification_question;

        if (
          question &&
          !responseMessage.includes(question)
        ) {
          responseMessage += `\n\n❓ *Clarification needed:*\n${question}`;
        }

        // Guard against empty messages
        if (!responseMessage.trim()) {
          responseMessage = question || 'Please provide more details for your order.';
        }

        messageSent = await this.whatsappService.sendMessage(
          payload.sender_id,
          siteHeader + responseMessage,
        );
      }
    } else {
      let responseMessage = this.buildResponseMessage(
        matchedItems,
        session.isNew,
      );

      // Append clarification questions from non-MATCHED items
      const pendingItems = matchedItems.filter(i => i.status !== MatchStatus.MATCHED && i.clarificationQuestion);
      for (const item of pendingItems) {
        if (!responseMessage.includes(item.clarificationQuestion!)) {
          responseMessage += (responseMessage.trim() ? '\n\n' : '') + item.clarificationQuestion!;
        }
      }

      // Guard against empty messages
      if (!responseMessage.trim()) {
        responseMessage = 'Your order has been noted. Please provide any additional details.';
      }

      messageSent = await this.whatsappService.sendMessage(
        payload.sender_id,
        siteHeader + responseMessage,
      );
    }

    return {
      status: overallStatus,
      items_processed: matchedItems.length,
      message_sent: messageSent,
      session_id: session.id,
    };
  }
}
