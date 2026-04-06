import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { WebhookService } from '../src/webhook/webhook.service';

const SENDER_ID = '918590836052';

// Payload 1: Site 2128, Customer 1065641
const TEXT_1 = JSON.stringify({
    customer_code: '1065641',
    site_code: '2128',
    products: [
        { article_code: '3000562', description: 'Onion Shallot (Small) 1x4kg', unit: 'BAG', quantity: 2 },
        { article_code: '1023774', description: 'Elephant Guard (Suran) yam', unit: 'BAG', quantity: 2 },
        { article_code: '1023758', description: 'Curd Chill CTN', unit: 'CAR', quantity: 2 },
        { article_code: '1000597', description: 'Palada 200gm', unit: 'CAR', quantity: 2 },
        { article_code: '1016348', description: 'Ginger China', unit: 'CAR', quantity: 2 },
        { article_code: '1053593', description: 'Onion India XXL CAR 20kg big size', unit: 'CAR', quantity: 10 },
        { article_code: '1023679', description: 'Banana Dole Philippines** Green', unit: 'CAR', quantity: 2 },
        { article_code: '1023954', description: 'Orange Valencia Egypt 72pcs', unit: 'CAR', quantity: 1 },
        { article_code: '1023931', description: 'Orange Navel Egypt 72pcs', unit: 'CAR', quantity: 1 },
        { article_code: '1052988', description: 'Necta Banana Cavendish CTN(S) 3kg green', unit: 'CAR', quantity: 1 },
        { article_code: '3002261', description: 'Jfresh Tomato Pack (M) 1kg', unit: 'PAC', quantity: 2 },
    ],
});

// Payload 2: Site 2119, Customer 1003435
const TEXT_2 = JSON.stringify({
    customer_code: '1003435',
    site_code: '2119',
    products: [
        { article_code: '1024000', description: 'Potato (Green Bag)-A 15kg', unit: 'BAG', quantity: 3 },
        { article_code: '1058157', description: 'Potato Lebanon 7kg Matti bag', unit: 'BAG', quantity: 4 },
        { article_code: '1024046', description: 'Tomato Bunch Egypt**IRAN-G/H', unit: 'CAR', quantity: 5 },
        { article_code: '1014830', description: 'Mint Leaves (Podhina)', unit: 'BAG', quantity: 1 },
        { article_code: '1023969', description: 'Parcelly Local', unit: 'BAG', quantity: 1 },
        { article_code: '3000516', description: 'Garlic Peeled 4X2.5kg=10KG', unit: 'CAR', quantity: 2 },
        { article_code: '1053593', description: 'Onion India XXL CAR Apx 20kg', unit: 'CAR', quantity: 5 },
        { article_code: '3000890', description: 'Avocado Kenya Container', unit: 'CAR', quantity: 2 },
        { article_code: '1023831', description: 'Kiwi Iran 1x6', unit: 'CAR', quantity: 1 },
        { article_code: '1052988', description: 'Necta Banana Cavendish CTN(S) 3kg', unit: 'CAR', quantity: 1 },
        { article_code: '3002240', description: 'Jfresh Carrot Pack(M) 1 kg', unit: 'PAC', quantity: 2 },
        { article_code: '1002176', description: 'Bustan White Eggs Tray Large 12x30', unit: 'CAR', quantity: 2 },
        { article_code: '3002695', description: 'Emirates White Eggs Tray Large 12x30', unit: 'CAR', quantity: 5 },
    ],
});

function send(webhookService: WebhookService, text: string) {
    return webhookService.processWebhook({
        sender_id: SENDER_ID,
        text,
        customer_name: 'Test User',
    });
}

/**
 * Skip all pending ASK_USER items until "done" is accepted
 */
async function skipAllPendingAndDone(webhookService: WebhookService, stepRef: { step: number }): Promise<any> {
    let maxAttempts = 20;
    while (maxAttempts-- > 0) {
        const probeRes = await send(webhookService, 'done');
        if (probeRes.status === 'awaiting_final_confirmation' || probeRes.status === 'no_items') {
            console.log(`\n  📋 STEP ${stepRef.step}: "done" accepted`);
            console.log('  Response:', JSON.stringify(probeRes, null, 2));
            stepRef.step++;
            return probeRes;
        }
        // pending item blocking — skip it
        console.log(`\n  ⏩ STEP ${stepRef.step}: Skipping pending item...`);
        const skipRes = await send(webhookService, 'skip');
        console.log('  Response status:', skipRes.status);
        stepRef.step++;
    }
    throw new Error('Too many pending items to skip!');
}

async function bootstrap() {
    const app = await NestFactory.createApplicationContext(AppModule);
    const webhookService = app.get(WebhookService);

    console.log('\n' + '='.repeat(70));
    console.log('MULTI-SITE ORDER TEST');
    console.log('='.repeat(70));

    const stepRef = { step: 1 };

    try {
        // ── Send Image 1 (Site 2128) ──
        console.log(`\n📸 STEP ${stepRef.step}: Send Image 1 - Site 2128, Customer 1065641 (11 items)`);
        const payload1Text = `[{"text": ${JSON.stringify(TEXT_1)}}]`;
        const res1 = await send(webhookService, payload1Text);
        console.log('Result:', res1.status, `(${res1.items_processed} items)`);
        stepRef.step++;

        // ── Skip all pending from Image 1 and say done ──
        console.log(`\n🔄 Resolving pending items from Image 1...`);
        await skipAllPendingAndDone(webhookService, stepRef);

        // ── Send Image 2 (Site 2119) ──
        console.log(`\n📸 STEP ${stepRef.step}: Send Image 2 - Site 2119, Customer 1003435 (13 items)`);
        const payload2Text = `[{"text": ${JSON.stringify(TEXT_2)}}]`;
        const res2 = await send(webhookService, payload2Text);
        console.log('Result:', res2.status, `(${res2.items_processed} items)`);
        stepRef.step++;

        // ── Skip all pending from Image 2 and say done ──
        console.log(`\n🔄 Resolving pending items from Image 2...`);
        await skipAllPendingAndDone(webhookService, stepRef);

        // ── Confirm first site ──
        console.log(`\n✅ STEP ${stepRef.step}: "yes" to confirm first site`);
        const resC1 = await send(webhookService, 'yes');
        console.log('Result:', JSON.stringify(resC1, null, 2));
        stepRef.step++;

        // ── Confirm second site ──
        console.log(`\n✅ STEP ${stepRef.step}: "yes" to confirm second site`);
        const resC2 = await send(webhookService, 'yes');
        console.log('Result:', JSON.stringify(resC2, null, 2));
        stepRef.step++;

        console.log('\n' + '='.repeat(70));
        console.log('TEST COMPLETE');
        console.log('='.repeat(70));

    } catch (err: any) {
        console.error('\n❌ Error:', err.message);
        console.error(err.stack);
    } finally {
        await app.close();
    }
}

bootstrap();
