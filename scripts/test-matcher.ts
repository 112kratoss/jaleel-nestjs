
import { MatcherService } from '../src/matcher/matcher.service';

// Mock ConfigService
class MockConfigService {
    get(key: string) {
        return process.env[key];
    }
}

// Mock DatabaseService
class MockDatabaseService {
    async getProducts() {
        return [
            { articleCode: '1001', description: 'Jackfruit', uom: 'kg', price: '5.00' },
            { articleCode: '3000602', description: 'Pomegranate (Anar Red) Yemen', uom: 'CAR', price: '31.00' },
            { articleCode: '3000084', description: 'Anar Egypt', uom: 'CAR', price: '28.00' },
        ];
    }
}

async function run() {
    // @ts-ignore
    const configService = new MockConfigService();
    // @ts-ignore
    const databaseService = new MockDatabaseService();

    // @ts-ignore
    const matcherService = new MatcherService(configService, databaseService);

    console.log('Initializing MatcherService...');
    await matcherService.onModuleInit();

    const input = "jack fruit 2 kg";
    console.log(`Processing input: "${input}"`);

    try {
        const extraction = await matcherService.extractItems(input);
        console.log('Extraction Result:', JSON.stringify(extraction, null, 2));

        if (extraction.items && extraction.items.length > 0) {
            const matched = matcherService.matchItems(extraction.items);
            console.log('Match Result:', JSON.stringify(matched, null, 2));
        } else {
            console.log('No items extracted.');
        }
    } catch (error) {
        console.error('Error during processing:', error);
    }
}

run();
