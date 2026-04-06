# Jaleel Order Processing API (NestJS)

A WhatsApp-based order processing backend for produce wholesale, built with NestJS, Drizzle ORM, and Bun runtime.

## 🚀 Live URLs

| Environment | URL |
|-------------|-----|
| **Production** | https://jaleel-nestjs.fly.dev |
| **Swagger Docs** | https://jaleel-nestjs.fly.dev/docs |
| **Health Check** | https://jaleel-nestjs.fly.dev/health |

---

## 📋 Table of Contents

- [Tech Stack](#tech-stack)
- [Prerequisites](#prerequisites)
- [Local Development](#local-development)
- [Environment Variables](#environment-variables)
- [Deployment](#deployment)
- [Updating Production](#updating-production)
- [Project Structure](#project-structure)
- [API Documentation](#api-documentation)

---

## 🛠 Tech Stack

| Technology | Purpose |
|------------|---------|
| **NestJS** | Backend framework |
| **Bun** | JavaScript runtime & package manager |
| **Drizzle ORM** | Type-safe database ORM |
| **PostgreSQL** | Database (via Supabase) |
| **Google Gemini** | AI for product extraction |
| **Fuzzball** | Fuzzy string matching |
| **Fly.io** | Cloud deployment |

---

## 📦 Prerequisites

- [Bun](https://bun.sh/) >= 1.0
- [Fly CLI](https://fly.io/docs/hands-on/install-flyctl/) (for deployment)
- PostgreSQL database (Supabase recommended)
- Google Gemini API key
- WhatsApp API credentials

---

## 💻 Local Development

### 1. Clone and Install

```bash
cd jaleel-nestjs
bun install
```

### 2. Configure Environment

```bash
cp env.example .env
```

Edit `.env` with your credentials (see [Environment Variables](#environment-variables)).

### 3. Run Development Server

```bash
bun run start:dev
```

Server starts at `http://localhost:8000`

### 4. Run Production Build Locally

```bash
bun run build
bun run start:prod
```

---

## 🔐 Environment Variables

Create a `.env` file with the following:

```env
# Database - Supabase PostgreSQL
DATABASE_URL=postgresql://postgres.[project-ref]:[password]@aws-0-[region].pooler.supabase.com:6543/postgres

# Google Gemini AI
GEMINI_API_KEY=your_gemini_api_key

# WhatsApp API
WA_API_URL=https://wa-api.cloud/api/v1/messages
WA_ACTIONS_URL=https://wa-api.cloud/api/v1/conversation-actions
WA_AUTH_TOKEN=your_whatsapp_auth_token

# Staff notifications (comma-separated)
STAFF_EMAILS=admin@example.com,manager@example.com

# Server
PORT=8000
NODE_ENV=development
```

---

## 🚀 Deployment

### First-Time Deployment to Fly.io

#### 1. Install Fly CLI

```bash
curl -L https://fly.io/install.sh | sh
```

Add to your shell profile:
```bash
export FLYCTL_INSTALL="$HOME/.fly"
export PATH="$FLYCTL_INSTALL/bin:$PATH"
```

#### 2. Login to Fly.io

```bash
flyctl auth login
```

#### 3. Launch the App

```bash
cd jaleel-nestjs
flyctl launch --no-deploy
```

#### 4. Set Secrets

```bash
# Import from .env file
cat ../.env | flyctl secrets import

# Or set individually
flyctl secrets set DATABASE_URL="your_database_url"
flyctl secrets set GEMINI_API_KEY="your_api_key"
flyctl secrets set WA_API_URL="your_wa_url"
flyctl secrets set WA_ACTIONS_URL="your_wa_actions_url"
flyctl secrets set WA_AUTH_TOKEN="your_wa_token"
flyctl secrets set STAFF_EMAILS="email1@example.com,email2@example.com"
```

#### 5. Deploy

```bash
flyctl deploy
```

---

## 🔄 Updating Production

### Quick Update (Most Common)

```bash
cd jaleel-nestjs
flyctl deploy
```

### Update with New Secrets

```bash
# Update a specific secret
flyctl secrets set GEMINI_API_KEY="new_api_key"

# The app will automatically restart
```

### View Deployment Status

```bash
flyctl status
```

### View Logs

```bash
# Live logs
flyctl logs

# Recent logs (no streaming)
flyctl logs --no-tail
```

### Rollback to Previous Version

```bash
# List releases
flyctl releases

# Rollback to specific version
flyctl deploy --image registry.fly.io/jaleel-nestjs:deployment-XXXXX
```

### Scale Resources

```bash
# Increase memory
flyctl scale memory 1024

# View current scale
flyctl scale show
```

### SSH into Production

```bash
flyctl ssh console
```

---

## 📁 Project Structure

```
jaleel-nestjs/
├── src/
│   ├── main.ts                 # Application entry point
│   ├── app.module.ts           # Root module
│   ├── common/
│   │   └── dto/
│   │       └── webhook.dto.ts  # Data transfer objects
│   ├── database/
│   │   ├── database.module.ts  # Database module
│   │   ├── database.service.ts # Database operations
│   │   └── schema.ts           # Drizzle schema
│   ├── matcher/
│   │   ├── matcher.module.ts   # Matcher module
│   │   └── matcher.service.ts  # Product matching logic
│   ├── webhook/
│   │   ├── webhook.module.ts   # Webhook module
│   │   ├── webhook.controller.ts # API endpoints
│   │   └── webhook.service.ts  # Business logic
│   ├── whatsapp/
│   │   ├── whatsapp.module.ts  # WhatsApp module
│   │   └── whatsapp.service.ts # WhatsApp API integration
│   └── tasks/
│       ├── tasks.module.ts     # Background tasks module
│       └── inactivity.task.ts  # Inactivity checker
├── dist/                       # Compiled output
├── Dockerfile                  # Docker configuration
├── fly.toml                    # Fly.io configuration
├── drizzle.config.ts          # Drizzle ORM config
├── package.json
├── tsconfig.json
└── README.md
```

---

## 📚 API Documentation

Interactive API documentation is available at:
- **Local**: http://localhost:8000/docs
- **Production**: https://jaleel-nestjs.fly.dev/docs

See [FEATURES.md](./FEATURES.md) for detailed feature documentation and API samples.

---

## 🧪 Testing

### Run Tests Locally

```bash
# Unit tests
bun run test

# E2E tests
bun run test:e2e
```

### Test Production API

```bash
# Health check
curl https://jaleel-nestjs.fly.dev/health

# Test webhook
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{"sender_id": "test123", "customer_name": "Test", "text": "5kg tomatoes"}'
```

---

## 🔧 Useful Commands

| Command | Description |
|---------|-------------|
| `bun install` | Install dependencies |
| `bun run start:dev` | Start development server |
| `bun run build` | Build for production |
| `bun run start:prod` | Start production server |
| `flyctl deploy` | Deploy to Fly.io |
| `flyctl logs` | View production logs |
| `flyctl status` | Check app status |
| `flyctl secrets list` | List all secrets |

---

## 📞 Support

For issues or questions, contact the development team or create an issue in the repository.

---

## 📄 License

Proprietary - Jaleel Trading
