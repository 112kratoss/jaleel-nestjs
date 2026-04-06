import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { GoogleGenerativeAI } from '@google/generative-ai';
import * as fuzz from 'fuzzball';
import {
  ExtractedItem,
  ExtractionResult,
  MatchedProduct,
  MatchStatus,
  ProductOption,
  IntentType,
} from '../common/dto/webhook.dto';
import { DatabaseService } from '../database/database.service';

// FIX #4: Constants for retry logic
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1000;

// FIX #5: Product cache refresh interval (5 minutes)
const PRODUCT_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

// Common typo corrections for produce
const TYPO_CORRECTIONS: Record<string, string> = {
  'mango rape': 'mango ripe',
  'mango ripe': 'mango ripe',
  tomatos: 'tomatoes',
  tomatoe: 'tomatoes',
  potatos: 'potatoes',
  potatoe: 'potatoes',
  cabege: 'cabbage',
  cabag: 'cabbage',
  avacado: 'avocado',
  avacodos: 'avocados',
  bannana: 'banana',
  banannas: 'bananas',
  capsicam: 'capsicum',
  brocoli: 'broccoli',
  coliflower: 'cauliflower',
  leman: 'lemon',
  leamon: 'lemon',
  orang: 'orange',
  orenge: 'orange',
  strwberry: 'strawberry',
  bluberry: 'blueberry',
  rasberry: 'raspberry',
};

// Unit mappings
const UNIT_MAPPINGS: Record<string, string> = {
  carton: 'CAR',
  ctn: 'CAR',
  car: 'CAR',
  box: 'CAR',
  boxes: 'CAR',
  kg: 'KG',
  kilo: 'KG',
  kilos: 'KG',
  kilogram: 'KG',
  piece: 'EA',
  pieces: 'EA',
  pcs: 'EA',
  pc: 'EA',
  each: 'EA',
  pack: 'PAC',
  packs: 'PAC',
  packet: 'PAC',
  bunch: 'BUN',
  bunches: 'BUN',
  bag: 'BAG',
  bags: 'BAG',
};

function correctTypos(text: string): string {
  let textLower = text.toLowerCase();
  for (const [typo, correction] of Object.entries(TYPO_CORRECTIONS)) {
    textLower = textLower.replace(typo, correction);
  }
  return textLower;
}

export function normalizeUnit(unit: string | undefined): string | undefined {
  if (!unit) return undefined;
  return UNIT_MAPPINGS[unit.toLowerCase().trim()] || unit.toUpperCase();
}

interface ProductData {
  articleCode: string;
  description: string;
  uom: string;
  price: string;
}

@Injectable()
export class MatcherService implements OnModuleInit {
  private readonly logger = new Logger(MatcherService.name);
  private products: ProductData[] = [];
  private productsLastUpdated: Date | null = null;
  private genAI: GoogleGenerativeAI;
  private model: any;

  constructor(
    private configService: ConfigService,
    private databaseService: DatabaseService,
  ) {
    const apiKey = this.configService.get<string>('GEMINI_API_KEY') || '';
    this.genAI = new GoogleGenerativeAI(apiKey);
    this.model = this.genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
  }

  async onModuleInit() {
    // Load products on startup
    await this.refreshProducts();
  }

  /**
   * FIX #5: Refresh product catalog from database
   * Called on startup and periodically to pick up catalog changes
   */
  async refreshProducts(): Promise<void> {
    try {
      const products = await this.databaseService.getProducts();
      this.products = products;
      this.productsLastUpdated = new Date();
      this.logger.log(
        `Loaded ${this.products.length} products into matcher (refreshed at ${this.productsLastUpdated.toISOString()})`,
      );
    } catch (error) {
      this.logger.error('Failed to refresh products:', error);
      // Don't clear existing products on failure
    }
  }

  /**
   * FIX #5: Periodic product refresh every 5 minutes
   */
  @Interval(PRODUCT_REFRESH_INTERVAL_MS)
  async handleProductRefresh() {
    this.logger.debug('Triggering periodic product refresh...');
    await this.refreshProducts();
  }

  /**
   * Get product count (for health checks)
   */
  getProductCount(): number {
    return this.products.length;
  }

  /**
   * Get last refresh time (for health checks)
   */
  getLastRefreshTime(): Date | null {
    return this.productsLastUpdated;
  }

  /**
   * FIX #4: Helper function for retry with exponential backoff
   */
  private async withRetry<T>(
    operation: () => Promise<T>,
    operationName: string,
    maxRetries: number = MAX_RETRIES,
  ): Promise<T> {
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await operation();
      } catch (error) {
        lastError = error as Error;
        this.logger.warn(
          `${operationName} attempt ${attempt}/${maxRetries} failed: ${lastError.message}`,
        );

        if (attempt < maxRetries) {
          const delay = RETRY_DELAY_MS * Math.pow(2, attempt - 1); // Exponential backoff
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }

    throw lastError;
  }

  /**
   * Parse natural language quantity strings
   * Examples: "half kilo" -> (0.5, "kg"), "500g" -> (0.5, "kg")
   */
  parseNaturalLanguageQuantity(text: string): { qty: number | null; uom: string | null } {
    let textLower = text.toLowerCase().trim();

    const wordQty: Record<string, number> = {
      half: 0.5,
      quarter: 0.25,
      one: 1.0,
      two: 2.0,
      dozen: 12.0,
    };

    let qty: number | null = null;
    let uom: string | null = null;

    // Check for word prefixes
    for (const [word, value] of Object.entries(wordQty)) {
      if (textLower.startsWith(word)) {
        qty = value;
        textLower = textLower.slice(word.length).trim();
        break;
      }
    }

    // Check for numbers
    if (qty === null) {
      const match = textLower.match(/^(\d+\.?\d*)/);
      if (match) {
        qty = parseFloat(match[1]);
        textLower = textLower.slice(match[1].length).trim();
      }
    }

    // Parse UOM
    if (textLower) {
      textLower = textLower
        .replace(/of a/g, '')
        .replace(/an/g, '')
        .replace(/\bk\b/g, 'kg') // Fix: handle "2k" or "2k g" as kg
        .trim();

      for (const unitKey of Object.keys(UNIT_MAPPINGS)) {
        if (textLower.startsWith(unitKey) || textLower === unitKey) {
          uom = unitKey;
          break;
        }
      }

      if (!uom) {
        const parts = textLower.split(/\s+/);
        uom = parts[0] || textLower;
      }
    }

    // Handle gram to kg conversion
    if (['g', 'gm', 'gram', 'grams'].includes(uom || '') && qty !== null) {
      qty = qty / 1000.0;
      uom = 'kg';
    }

    return { qty, uom };
  }

  /**
   * FIX #4: Use Gemini LLM to extract product items from user message
   * Now with retry logic and proper error handling
   * Support for JSON input (skips AI)
   */
  async extractItems(text: string): Promise<ExtractionResult> {
    // 1. Try to parse as JSON first (Fast Path for App input)
    try {
      if (text.trim().startsWith('[') || text.trim().startsWith('{')) {
        let parsed: any;
        // Handle array wrapper if present
        if (text.trim().startsWith('[')) {
          const arr = JSON.parse(text);
          if (arr.length > 0 && arr[0].text) {
            const inner = JSON.parse(arr[0].text);
            parsed = inner;
          } else {
            parsed = arr;
          }
        } else {
          parsed = JSON.parse(text);
        }

        // Check if it matches expected schema
        if (parsed.products && Array.isArray(parsed.products)) {
          this.logger.log(`Detected structured JSON input with ${parsed.products.length} items`);

          const items: ExtractedItem[] = parsed.products.map((p: any) => ({
            rawText: p.description || p.article_code || 'Product',
            itemName: p.description || 'Unknown Product',
            quantity: p.quantity,
            uom: normalizeUnit(p.unit),
            articleCode: p.article_code,
          }));

          return {
            isProductMessage: true,
            items,
            rawMessage: text,
            siteCode: parsed.site_code || undefined,
            customerCode: parsed.customer_code || undefined,
          };
        }
      }
    } catch (e) {
      // Not JSON or invalid format - proceed to AI extraction
      // this.logger.debug('Not a valid JSON order, using AI extraction');
    }

    const prompt = `You are an expert at extracting grocery/produce orders from text.
        
Analyze the message and extract each product mentioned with:
- item_name: The product name (fix typos like "mango rape" -> "mango ripe")
- quantity: The exact number mentioned (MUST be null if not explicitly stated. Do NOT assume 1)
- uom: Unit of measure - kg, carton, piece, pack, bunch (or null if not specified)
- origin: Country/origin if mentioned - Italy, Mexico, Kenya, Local (or null)
- raw_text: The exact text segment for this product (e.g. "5kg Tomato", "2k g mango")

**Rules for is_product_message**:
1. If the message mentions any grocery items (even if just one word like "Ginger"), set true.
2. If the message is just a greeting, number, or unrelated confirmation, set false.

**Examples**:
- "Ginger" -> {"is_product_message": true, "items": [{"item_name": "Ginger", "quantity": null, "raw_text": "Ginger"}]}
- "5kg Tomato" -> {"is_product_message": true, "items": [{"item_name": "Tomato", "quantity": 5, "uom": "kg", "raw_text": "5kg Tomato"}]}
- "hello" -> {"is_product_message": false, "items": []}
- "1" or "5" -> {"is_product_message": false, "items": []}

Return ONLY valid JSON:
{
  "is_product_message": true or false,
  "items": [...]
}

User message: ${text}`;

    try {
      // FIX #4: Use retry logic for AI extraction
      const result = await this.withRetry(
        async () => {
          const response = await this.model.generateContent(prompt);
          return response;
        },
        'Gemini extraction',
        MAX_RETRIES,
      );

      let responseText = result.response.text().trim();

      // Clean up markdown wrapping
      if (responseText.startsWith('```')) {
        responseText = responseText.split('```')[1];
        if (responseText.startsWith('json')) {
          responseText = responseText.slice(4);
        }
      }
      responseText = responseText.trim();

      const parsed = JSON.parse(responseText);

      const items: ExtractedItem[] = (parsed.items || []).map((item: any) => ({
        rawText: item.raw_text || item.item_name || '',
        itemName: correctTypos(item.item_name || ''),
        quantity: item.quantity,
        uom: normalizeUnit(item.uom),
        origin: item.origin,
      }));

      this.logger.debug(
        `Extracted ${items.length} items from message: "${text.substring(0, 50)}..."`,
      );

      return {
        isProductMessage: parsed.is_product_message || false,
        items,
        rawMessage: !parsed.is_product_message ? text : undefined,
      };
    } catch (error) {
      // FIX #4: Log error with full context and return error indicator
      this.logger.error(
        `AI extraction failed after ${MAX_RETRIES} retries for message: "${text}"`,
        error,
      );

      // Return a special error state that can be handled by webhook
      // Instead of silently failing, we mark it as needing manual review
      return {
        isProductMessage: false,
        items: [],
        rawMessage: text,
        // @ts-ignore - extending type for error case
        extractionError: true,
        errorMessage: (error as Error).message,
      };
    }
  }

  /**
   * Find products matching the item name using fuzzy matching
   */
  private fuzzyMatch(
    itemName: string,
    origin?: string,
  ): Array<{ product: ProductData; score: number }> {
    const matches: Array<{ product: ProductData; score: number }> = [];
    const itemLower = itemName.toLowerCase();

    for (const product of this.products) {
      const desc = (product.description || '').toLowerCase();

      // Calculate fuzzy scores
      const partialScore = fuzz.partial_ratio(itemLower, desc);
      const ratioScore = fuzz.ratio(itemLower, desc);

      // FIX: Use average score to balance partial matching with overall similarity
      // This prevents weak partial matches like "Jack Fruit" matching "Kaka Fruit"
      // while still allowing strong partial matches.
      let score = (partialScore + ratioScore) / 2;

      // Boost/penalize based on origin
      if (origin) {
        const originLower = origin.toLowerCase();
        if (desc.includes(originLower)) {
          score += 20;
        } else if (
          ['local', 'italy', 'mexico', 'kenya', 'spain'].some((o) =>
            desc.includes(o),
          )
        ) {
          score -= 50;
        }
      }

      // Increased threshold to 75 to exclude weak matches (like "jack fruit" -> "kaka fruit" with score 73.5)
      if (score >= 75) {
        matches.push({ product, score });
      }
    }

    // Sort by score descending
    matches.sort((a, b) => b.score - a.score);
    return matches;
  }

  /**
   * Match a single extracted item to catalog
   * Implements "Jaleel Rules" with 3-tier matching:
   *   Tier 1: Direct article code match
   *   Tier 2: Exact name match (case-insensitive)
   *   Tier 3: Generic name detection → show all variants
   *   Fallback: Fuzzy match (existing behavior)
   */
  matchItem(item: ExtractedItem): MatchedProduct {
    // ── Tier 1: Direct Article Code Match (Fastest & Most Accurate) ──
    if (item.articleCode) {
      const product = this.products.find(p => p.articleCode === item.articleCode);
      if (product) {
        return {
          userItem: item.itemName,
          articleCode: product.articleCode,
          articleName: product.description,
          uom: product.uom,
          price: product.price,
          quantity: item.quantity,
          confidence: 'High',
          status: MatchStatus.MATCHED,
        };
      }
      this.logger.warn(`Article code ${item.articleCode} not found in catalog, falling back to description match`);
    }

    const itemLower = item.itemName.toLowerCase().trim();

    // ── Tier 2: Generic Name Detection → Show ALL Variants ──
    // This goes before Exact Match so a generic word like "potato" triggers variants,
    // even if there is an exact product named "Potato" in the catalog.
    const inputWords = itemLower.split(' ').filter(w => w.length > 0);

    const variantProducts = this.products.filter(p => {
      const desc = (p.description || '').toLowerCase();

      // Check 1: exact prefix match (e.g. "apple" -> "apple red")
      const isPrefix = desc.startsWith(itemLower + ' ') || desc === itemLower;

      // Check 2: all words match anywhere (e.g. "green apple" -> "apple green china")
      // Only apply this if the input has multiple words to avoid over-matching single short words everywhere
      const isWordMatch = inputWords.length > 1 && inputWords.every(word => desc.includes(word));

      return isPrefix || isWordMatch;
    });

    // Deduplicate by article code (same product can appear with different UOMs)
    const seenCodes = new Set<string>();
    let uniqueVariants = variantProducts.filter(p => {
      if (seenCodes.has(p.articleCode)) return false;
      seenCodes.add(p.articleCode);
      return true;
    });

    // Strict UOM filtering removed as per user request to preserve the UOM Mismatch Flow

    if (uniqueVariants.length === 1) {
      const best = uniqueVariants[0];

      // Still need quantity if missing
      if (item.quantity === undefined || item.quantity === null) {
        return {
          userItem: item.rawText,
          articleCode: best.articleCode,
          articleName: best.description,
          uom: item.uom || best.uom,
          price: best.price,
          quantity: undefined,
          status: MatchStatus.ASK_USER,
          confidence: 'Medium',
          clarificationQuestion: `🛒 *${best.description}*: How much do you need? (e.g., '1', '5 kg', '2 boxes')`,
          needsQuantityClarification: true,
        };
      }

      return {
        userItem: item.rawText,
        articleCode: best.articleCode,
        articleName: best.description,
        uom: item.uom || best.uom,
        price: best.price,
        quantity: item.quantity,
        confidence: 'High',
        status: MatchStatus.MATCHED,
      };
    } else if (uniqueVariants.length >= 2) {
      this.logger.debug(
        `Generic name detected: "${item.itemName}" matches ${uniqueVariants.length} variants (${variantProducts.length} total with UOM dupes)`,
      );

      // Filter variants by requested UOM if specified
      let displayVariants = uniqueVariants;
      if (item.uom) {
        const normalizedRequestedUom = normalizeUnit(item.uom)?.toUpperCase() || '';
        const uomFiltered = uniqueVariants.filter(p => {
          const pUom = (p.uom || '').toUpperCase();
          return pUom === normalizedRequestedUom;
        });
        if (uomFiltered.length === 1) {
          // Only one variant matches the requested UOM — auto-match it
          const best = uomFiltered[0];
          return {
            userItem: item.rawText,
            articleCode: best.articleCode,
            articleName: best.description,
            uom: item.uom || best.uom,
            price: best.price,
            quantity: item.quantity,
            confidence: 'High',
            status: MatchStatus.MATCHED,
          };
        }
        if (uomFiltered.length > 1) {
          displayVariants = uomFiltered;
        }
        // If 0 match, keep all variants (fallback)
      }

      const numberedOptions: string[] = [];
      const optionList: ProductOption[] = [];

      displayVariants.forEach((product, idx) => {
        const num = idx + 1;
        numberedOptions.push(`${num}. ${product.description} - ${product.uom}`);
        optionList.push({
          num,
          code: product.articleCode,
          name: product.description,
          price: product.price,
          uom: product.uom,
        });
      });

      const qtyText = item.quantity ? ` (${item.quantity}${item.uom ? ' ' + item.uom : ''} requested)` : '';
      const question =
        `🛒 *${item.itemName.toUpperCase()}${qtyText}:*\n` +
        numberedOptions.join('\n') +
        `\n\nReply with number (1-${numberedOptions.length})`;

      const best = uniqueVariants[0];
      return {
        userItem: item.rawText,
        articleCode: best.articleCode,
        articleName: best.description,
        uom: item.uom || best.uom,
        price: best.price,
        quantity: item.quantity,
        status: MatchStatus.ASK_USER,
        confidence: 'Low',
        clarificationQuestion: question,
        multipleOptions: optionList,
      };
    }

    // ── Tier 3: Exact Name Match (case-insensitive) ──
    const exactMatch = this.products.find(
      p => (p.description || '').toLowerCase().trim() === itemLower,
    );

    if (exactMatch) {
      this.logger.debug(`Exact name match: "${item.itemName}" → "${exactMatch.description}"`);

      // Still need quantity if missing
      if (item.quantity === undefined || item.quantity === null) {
        return {
          userItem: item.rawText,
          articleCode: exactMatch.articleCode,
          articleName: exactMatch.description,
          uom: item.uom || exactMatch.uom,
          price: exactMatch.price,
          quantity: undefined,
          status: MatchStatus.ASK_USER,
          confidence: 'High',
          clarificationQuestion: `🛒 *${exactMatch.description}*: How much do you need? (e.g., '1', '5 kg', '2 boxes')`,
          needsQuantityClarification: true,
        };
      }

      return {
        userItem: item.rawText,
        articleCode: exactMatch.articleCode,
        articleName: exactMatch.description,
        uom: item.uom || exactMatch.uom,
        price: exactMatch.price,
        quantity: item.quantity,
        confidence: 'High',
        status: MatchStatus.MATCHED,
      };
    }

    // ── Fallback: Fuzzy Match (existing behavior) ──
    const matches = this.fuzzyMatch(item.itemName, item.origin);

    if (!matches.length) {
      // ── Tier 5: First-Word Fallback for Unmatched Complex Strings ──
      const firstWord = itemLower.split(' ')[0];
      if (firstWord && firstWord.length > 2 && firstWord !== itemLower) {
        const fallbackProducts = this.products.filter(p => {
          const desc = (p.description || '').toLowerCase();
          return desc.startsWith(firstWord + ' ') || desc === firstWord;
        });

        const seenFallbackCodes = new Set<string>();
        let uniqueFallbackVariants = fallbackProducts.filter(p => {
          if (seenFallbackCodes.has(p.articleCode)) return false;
          seenFallbackCodes.add(p.articleCode);
          return true;
        });

        // Strict UOM filtering removed as per user request to preserve the UOM Mismatch Flow

        if (uniqueFallbackVariants.length === 1) {
          const best = uniqueFallbackVariants[0];

          // Still need quantity if missing
          if (item.quantity === undefined || item.quantity === null) {
            return {
              userItem: item.rawText,
              articleCode: best.articleCode,
              articleName: best.description,
              uom: item.uom || best.uom,
              price: best.price,
              quantity: undefined,
              status: MatchStatus.ASK_USER,
              confidence: 'Medium',
              clarificationQuestion: `🛒 *${best.description}*: How much do you need? (e.g., '1', '5 kg', '2 boxes')`,
              needsQuantityClarification: true,
            };
          }

          return {
            userItem: item.rawText,
            articleCode: best.articleCode,
            articleName: best.description,
            uom: item.uom || best.uom,
            price: best.price,
            quantity: item.quantity,
            confidence: 'High',
            status: MatchStatus.MATCHED,
          };
        } else if (uniqueFallbackVariants.length >= 2) {
          this.logger.debug(`Fuzzy failed for "${item.itemName}", but fallback word "${firstWord}" matched ${uniqueFallbackVariants.length} variants`);

          // Filter by requested UOM if specified
          let displayVariants = uniqueFallbackVariants;
          if (item.uom) {
            const normalizedRequestedUom = normalizeUnit(item.uom)?.toUpperCase() || '';
            const uomFiltered = uniqueFallbackVariants.filter(p => {
              const pUom = (p.uom || '').toUpperCase();
              return pUom === normalizedRequestedUom;
            });
            if (uomFiltered.length === 1) {
              const best = uomFiltered[0];
              return {
                userItem: item.rawText,
                articleCode: best.articleCode,
                articleName: best.description,
                uom: item.uom || best.uom,
                price: best.price,
                quantity: item.quantity,
                confidence: 'High',
                status: MatchStatus.MATCHED,
              };
            }
            if (uomFiltered.length > 1) {
              displayVariants = uomFiltered;
            }
          }

          const numberedOptions: string[] = [];
          const optionList: ProductOption[] = [];

          displayVariants.forEach((product, idx) => {
            const num = idx + 1;
            numberedOptions.push(`${num}. ${product.description} - ${product.uom}`);
            optionList.push({
              num,
              code: product.articleCode,
              name: product.description,
              price: product.price,
              uom: product.uom,
            });
          });

          const qtyText = item.quantity ? ` (${item.quantity}${item.uom ? ' ' + item.uom : ''} requested)` : '';
          const question =
            `🛒 *${firstWord.toUpperCase()}${qtyText}:*\n` +
            numberedOptions.join('\n') +
            `\n\nReply with number (1-${numberedOptions.length})`;

          const best = uniqueFallbackVariants[0];
          return {
            userItem: item.rawText,
            articleCode: best.articleCode,
            articleName: best.description,
            uom: item.uom || best.uom,
            price: best.price,
            quantity: item.quantity,
            status: MatchStatus.ASK_USER,
            confidence: 'Low',
            clarificationQuestion: question,
            multipleOptions: optionList,
          };
        }
      }

      return {
        userItem: item.rawText,
        quantity: item.quantity,
        uom: item.uom,
        status: MatchStatus.NOT_AVAILABLE,
        confidence: 'Low',
        clarificationQuestion: `Sorry, I couldn't find '${item.itemName}' in our catalog. Could you check the name?`,
      };
    }

    // Multiple good matches - show numbered list
    const topMatches = matches.filter((m) => m.score >= 80);

    if (topMatches.length > 1) {
      // Filter by requested UOM if specified
      let displayMatches = topMatches;
      if (item.uom) {
        const normalizedRequestedUom = normalizeUnit(item.uom)?.toUpperCase() || '';
        const uomFiltered = topMatches.filter(m => {
          const pUom = (m.product.uom || '').toUpperCase();
          return pUom === normalizedRequestedUom;
        });
        if (uomFiltered.length === 1) {
          const best = uomFiltered[0].product;
          return {
            userItem: item.rawText,
            articleCode: best.articleCode,
            articleName: best.description,
            uom: item.uom || best.uom,
            price: best.price,
            quantity: item.quantity,
            confidence: 'High',
            status: MatchStatus.MATCHED,
          };
        }
        if (uomFiltered.length > 1) {
          displayMatches = uomFiltered;
        }
      }

      const numberedOptions: string[] = [];
      const optionList: ProductOption[] = [];

      displayMatches.forEach(({ product }, idx) => {
        const num = idx + 1;
        numberedOptions.push(`${num}. ${product.description} - ${product.uom}`);
        optionList.push({
          num,
          code: product.articleCode,
          name: product.description,
          price: product.price,
          uom: product.uom,
        });
      });

      const best = topMatches[0].product;
      const qtyText = item.quantity ? ` (${item.quantity}${item.uom ? ' ' + item.uom : ''} requested)` : '';

      const question =
        `🛒 *${item.itemName.toUpperCase()}${qtyText}:*\n` +
        numberedOptions.join('\n') +
        `\n\nReply with number (1-${numberedOptions.length})`;

      return {
        userItem: item.rawText,
        articleCode: best.articleCode,
        articleName: best.description,
        uom: item.uom || best.uom,
        price: best.price,
        quantity: item.quantity,
        status: MatchStatus.ASK_USER,
        confidence: 'Low',
        clarificationQuestion: question,
        multipleOptions: optionList,
      };
    }

    // Best match
    const { product: bestProduct, score } = matches[0];

    // Check origin integrity
    if (item.origin) {
      const originLower = item.origin.toLowerCase();
      const descLower = (bestProduct.description || '').toLowerCase();
      if (!descLower.includes(originLower)) {
        return {
          userItem: item.rawText,
          status: MatchStatus.NOT_AVAILABLE,
          confidence: 'Low',
          clarificationQuestion: `Sorry, '${item.itemName} ${item.origin}' is not available. Would you like a different origin?`,
        };
      }
    }

    // Check for missing quantity
    if (item.quantity === undefined || item.quantity === null) {
      return {
        userItem: item.rawText,
        articleCode: bestProduct.articleCode,
        articleName: bestProduct.description,
        uom: item.uom || bestProduct.uom,
        price: bestProduct.price,
        quantity: undefined,
        status: MatchStatus.ASK_USER,
        confidence: 'Medium',
        clarificationQuestion: `🛒 *${bestProduct.description}*: How much do you need? (e.g., '1', '5 kg', '2 boxes')`,
        needsQuantityClarification: true,
      };
    }

    const confidence = score >= 80 ? 'High' : 'Medium';

    return {
      userItem: item.rawText,
      articleCode: bestProduct.articleCode,
      articleName: bestProduct.description,
      uom: item.uom || bestProduct.uom,
      price: bestProduct.price,
      quantity: item.quantity,
      confidence,
      status: MatchStatus.MATCHED,
    };
  }

  /**
   * Match multiple items
   */
  matchItems(items: ExtractedItem[]): MatchedProduct[] {
    return items.map((item) => this.matchItem(item));
  }

  /**
   * Analyze the intent of a short message (e.g., "okay", "sure", "that's all")
   */
  async analyzeIntent(text: string): Promise<IntentType> {
    const textLower = text.toLowerCase().trim();

    // Fast path for obvious keywords
    if (['yes', 'y', 'ok', 'okay', 'sure', 'confirm', 'go ahead', 'yh', 'yeah', 'yea', 'yep'].includes(textLower)) return IntentType.CONFIRMATION;
    if (['no', 'n', 'cancel', 'stop', 'abort'].includes(textLower)) return IntentType.CANCEL;
    if (['done', 'ready', 'finish', 'finished', 'that\'s all', 'thats all'].includes(textLower)) return IntentType.DONE;
    if (['skip', 'next', 'pass'].includes(textLower)) return IntentType.SKIP;

    // Use AI for ambiguous cases
    const prompt = `Classify this short text into one of these intents:
    - CONFIRMATION (meaning: yes, agree, proceed, correct, right)
    - CANCEL (meaning: no, stop, wrong, disagree)
    - DONE (meaning: finished listing items, show me the summary)
    - SKIP (meaning: skip this item, move to next)
    - UNKNOWN (meaning: product name, question, or unclear)

    Text: "${text}"
    
    Return ONLY the intent name (e.g. CONFIRMATION).`;

    try {
      const result = await this.model.generateContent(prompt);
      const output = result.response.text().trim().toUpperCase();

      if (Object.values(IntentType).includes(output as IntentType)) {
        return output as IntentType;
      }
      return IntentType.UNKNOWN;
    } catch (error) {
      this.logger.warn(`Intent analysis failed: ${error}`);
      return IntentType.UNKNOWN; // Fallback
    }
  }
}
