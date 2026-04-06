import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Enable validation
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
    }),
  );

  // Enable CORS
  app.enableCors();

  // Swagger Documentation Setup
  const config = new DocumentBuilder()
    .setTitle('Jaleel Order Processing API')
    .setDescription(`
## WhatsApp Order Processing Backend

A backend system for processing grocery/produce orders via WhatsApp messages.

### Features
- **AI-Powered Extraction**: Uses Google Gemini to extract products from natural language
- **Fuzzy Matching**: Smart product matching with typo correction
- **Session Management**: Tracks orders per customer with daily reset at 3 AM UAE
- **Clarification Queue**: Handles multiple product variants one at a time
- **Order Confirmation**: Full order lifecycle (draft → confirm/cancel)

### Order Flow
1. User sends product message (e.g., "5kg tomatoes, 2 cartons mango")
2. System extracts products and matches to catalog
3. If multiple variants, asks user to select (reply with number)
4. User says "done" to see order summary
5. User says "yes" to confirm or "no" to cancel

### Commands
- **done/ready** - Show order summary
- **yes/confirm** - Confirm order
- **no/cancel** - Cancel order
- **skip** - Skip current item selection
    `)
    .setVersion('1.0.0')
    .addTag('webhook', 'Main order processing endpoint')
    .addTag('health', 'Health check endpoints')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, document, {
    customSiteTitle: 'Jaleel API Docs',
    customfavIcon: 'https://nestjs.com/img/logo-small.svg',
    customCss: `
      .swagger-ui .topbar { display: none }
      .swagger-ui .info .title { font-size: 2.5em }
    `,
  });

  const port = process.env.PORT || 8000;
  await app.listen(port, '0.0.0.0');

  console.log(`
╔═══════════════════════════════════════════════════════════════╗
║                                                               ║
║   🚀 Jaleel Order Processing API (NestJS)                    ║
║                                                               ║
║   Server running on: http://localhost:${port}                   ║
║   Swagger Docs: http://localhost:${port}/docs                   ║
║                                                               ║
╚═══════════════════════════════════════════════════════════════╝
  `);
}

bootstrap();
