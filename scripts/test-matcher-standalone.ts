
import { GoogleGenerativeAI } from '@google/generative-ai';
import * as fuzz from 'fuzzball';

// --- Interfaces & Enums ---

export enum MatchStatus {
    MATCHED = 'MATCHED',
    ASK_USER = 'ASK_USER',
    NOT_AVAILABLE = 'NOT_AVAILABLE',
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
    multipleOptions?: any[];
    needsUomClarification?: boolean;
    needsQuantityClarification?: boolean;
}

interface ProductData {
    articleCode: string;
    description: string;
    uom: string;
    price: string;
}

// --- Constants ---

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

// --- Helpers ---

function correctTypos(text: string): string {
    let textLower = text.toLowerCase();
    for (const [typo, correction] of Object.entries(TYPO_CORRECTIONS)) {
        textLower = textLower.replace(typo, correction);
    }
    return textLower;
}

function normalizeUnit(unit: string | undefined): string | undefined {
    if (!unit) return undefined;
    return UNIT_MAPPINGS[unit.toLowerCase().trim()] || unit.toUpperCase();
}

// --- Class ---

export class MatcherServiceStandalone {
    private products: ProductData[] = [];
    private genAI: GoogleGenerativeAI;
    private model: any;

    constructor(apiKey: string, products: ProductData[]) {
        this.genAI = new GoogleGenerativeAI(apiKey);
        this.model = this.genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
        this.products = products;
    }

    // Copied from MatcherService (stripped logging/retry decorators for simplicity)
    async extractItems(text: string): Promise<ExtractionResult> {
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
            const result = await this.model.generateContent(prompt);
            let responseText = result.response.text().trim();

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

            return {
                isProductMessage: parsed.is_product_message || false,
                items,
                rawMessage: !parsed.is_product_message ? text : undefined,
            };
        } catch (error) {
            console.error('AI extraction error:', error);
            return {
                isProductMessage: false,
                items: [],
                rawMessage: text,
                extractionError: true,
                errorMessage: (error as Error).message,
            };
        }
    }

    private fuzzyMatch(itemName: string, origin?: string): Array<{ product: ProductData; score: number }> {
        const matches: Array<{ product: ProductData; score: number }> = [];
        const itemLower = itemName.toLowerCase();

        for (const product of this.products) {
            const desc = (product.description || '').toLowerCase();

            // FIX: Use composite score
            const partial = fuzz.partial_ratio(itemLower, desc);
            const ratio = fuzz.ratio(itemLower, desc);

            let score = (partial + ratio) / 2;

            console.log(`Debug: "${itemLower}" vs "${desc}" -> Partial: ${partial}, Ratio: ${ratio}, Avg: ${score}`);

            if (origin) {
                const originLower = origin.toLowerCase();
                if (desc.includes(originLower)) {
                    score += 20;
                } else if (['local', 'italy', 'mexico', 'kenya', 'spain'].some((o) => desc.includes(o))) {
                    score -= 50;
                }
            }

            if (score >= 75) {
                matches.push({ product, score });
            }
        }

        matches.sort((a, b) => b.score - a.score);
        return matches;
    }

    matchItem(item: ExtractedItem): MatchedProduct {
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
        }

        const matches = this.fuzzyMatch(item.itemName, item.origin);

        if (!matches.length) {
            return {
                userItem: item.rawText,
                status: MatchStatus.NOT_AVAILABLE,
                confidence: 'Low',
                clarificationQuestion: `Sorry, I couldn't find '${item.itemName}' in our catalog. Could you check the name?`,
            };
        }

        const topMatches = matches.filter((m) => m.score >= 80);

        if (topMatches.length > 1) {
            const optionList = topMatches.map((m, idx) => ({
                num: idx + 1,
                code: m.product.articleCode,
                name: m.product.description,
                price: m.product.price,
                uom: m.product.uom,
            }));

            const numberedOptions: string[] = [];
            topMatches.forEach(({ product }, idx) => {
                const num = idx + 1;
                numberedOptions.push(`${num}. ${product.description} - ${product.uom}`);
            });


            return {
                userItem: item.rawText,
                articleCode: topMatches[0].product.articleCode,
                articleName: topMatches[0].product.description,
                uom: item.uom || topMatches[0].product.uom,
                price: topMatches[0].product.price,
                quantity: item.quantity,
                status: MatchStatus.ASK_USER,
                confidence: 'Low',
                clarificationQuestion: `🛒 *${item.itemName.toUpperCase()}*:\n` + numberedOptions.join('\n') + `\n\nReply with number (1-${numberedOptions.length})`,
                multipleOptions: optionList,
            };
        }

        const { product: bestProduct, score } = matches[0];

        // Check quantity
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
                clarificationQuestion: `🛒 *${bestProduct.description}*: How much do you need?`,
                needsQuantityClarification: true,
            };
        }

        return {
            userItem: item.rawText,
            articleCode: bestProduct.articleCode,
            articleName: bestProduct.description,
            uom: item.uom || bestProduct.uom,
            price: bestProduct.price,
            quantity: item.quantity,
            confidence: score >= 80 ? 'High' : 'Medium',
            status: MatchStatus.MATCHED,
        };
    }

    matchItems(items: ExtractedItem[]): MatchedProduct[] {
        return items.map((item) => this.matchItem(item));
    }
}

// --- Run ---

async function run() {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        console.error("GEMINI_API_KEY not found in env");
        return;
    }

    const mockProducts: ProductData[] = [
        { articleCode: 'KAKA001', description: 'Kaka Fruit-PAC', uom: 'KG', price: '15.00' },
        { articleCode: '1001', description: 'Jackfruit', uom: 'kg', price: '5.00' },
        { articleCode: '3000602', description: 'Pomegranate (Anar Red) Yemen', uom: 'CAR', price: '31.00' },
    ];

    const matcher = new MatcherServiceStandalone(apiKey, mockProducts);

    const input = "jack fruit 2 kg";
    console.log(`Processing input: "${input}"`);

    const extraction = await matcher.extractItems(input);
    console.log('Extraction Result:', JSON.stringify(extraction, null, 2));

    if (extraction.items && extraction.items.length > 0) {
        const matches = matcher.matchItems(extraction.items);
        console.log('Match Result:', JSON.stringify(matches, null, 2));
    } else {
        console.log("No items extracted");
    }
}

run();
