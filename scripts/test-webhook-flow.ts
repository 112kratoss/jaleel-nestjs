import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { WebhookService } from '../src/webhook/webhook.service';

async function bootstrap() {
    const app = await NestFactory.createApplicationContext(AppModule);
    const webhookService = app.get(WebhookService);

    console.log('Sending mock payload "jack fruit 2 kg"...');
    const payload1 = {
        sender_id: '918590836052',
        text: 'jack fruit 2 kg',
        customer_name: 'Test User',
        customer_code: '1065641',
    };

    try {
        const response1 = await webhookService.handleIncomingMessage(payload1);
        console.log('Response 1:', response1);

        console.log('\nSending mock payload "1 carton pomegranate anar red"...');
        const payload2 = {
            sender_id: '918590836052',
            text: '1 carton pomegranate anar red',
            customer_name: 'Test User',
            customer_code: '1065641',
        };
        const response2 = await webhookService.handleIncomingMessage(payload2);
        console.log('Response 2:', response2);

        console.log('\nSending mock payload "1" to confirm...');
        const payload3 = {
            sender_id: '918590836052',
            text: '1',
            customer_name: 'Test User',
            customer_code: '1065641',
        };
        const response3 = await webhookService.handleIncomingMessage(payload3);
        console.log('Response 3:', response3);

        console.log('\nSending mock payload "done" to trigger summary...');
        const payload4 = {
            sender_id: '918590836052',
            text: 'done',
            customer_name: 'Test User',
            customer_code: '1065641',
        };
        const response4 = await webhookService.handleIncomingMessage(payload4);
        console.log('Response 4:', response4);

    } catch (err: any) {
        console.error('Error in webhook flow:', err.message);
    } finally {
        await app.close();
    }
}

bootstrap();
