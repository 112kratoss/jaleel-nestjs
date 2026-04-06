# Jaleel Order Processing API - Features & API Reference

Complete documentation of features, business logic, and API samples.

---

## 📋 Table of Contents

- [Overview](#overview)
- [Core Features](#core-features)
- [API Endpoints](#api-endpoints)
- [Order Flow Examples](#order-flow-examples)
- [Business Logic Rules](#business-logic-rules)
- [Error Handling](#error-handling)

---

## 🎯 Overview

This API processes WhatsApp messages for a produce wholesale business. It extracts product orders from natural language, matches them to a product catalog, handles clarifications, and saves confirmed orders.

### Key Capabilities

| Feature | Description |
|---------|-------------|
| **AI Extraction** | Uses Google Gemini to parse natural language orders |
| **Fuzzy Matching** | Matches products even with typos or variations |
| **Variant Selection** | Handles products with multiple variants (origins, sizes) |
| **Session Management** | Tracks conversations with daily resets (3 AM UAE) |
| **Background Tasks** | Monitors inactive sessions, sends reminders |
| **Order Confirmation** | Multi-step confirmation with safeguards |

---

## ✨ Core Features

### 1. Product Extraction (AI-Powered)

The system uses Google Gemini AI to extract products from natural language:

```
Input: "I need 5kg tomatoes, 3 cartons of mango, and some onions"

Extracted:
- tomatoes: 5kg
- mango: 3 cartons
- onions: quantity unknown
```

### 2. Fuzzy Product Matching

Products are matched using fuzzy string matching with these rules:

- **Exact Match**: Direct catalog match → Auto-select
- **Multiple Matches**: Same name, different variants → Ask user to choose
- **Origin Integrity**: If user specifies origin, only show matching origins
- **No Match**: Product not found → Notify user

### 3. Variant Selection

When multiple product variants exist:

```
User: "mango"

System Response:
📦 Multiple options for "mango":
1. Mango Alphonso (India) - AED 45/carton
2. Mango Kent (Mexico) - AED 38/carton
3. Mango Tommy (Brazil) - AED 32/carton

Reply with the number of your choice (1-3)
```

### 4. Quantity/UOM Clarification

When quantity is missing:

```
User: "tomatoes"
System: "How much tomatoes do you need? (e.g. '5', '5 kg')"
User: "10 kg"
System: "✓ Added 10kg Tomatoes"
```

### 5. Session Management

- Sessions are tied to WhatsApp sender ID
- Daily reset at 3:00 AM UAE time
- Tracks: draft orders, pending selections, reminder status

### 6. Background Inactivity Task

Runs every 60 seconds to:
- Find sessions inactive > 3 minutes with pending items
- Send WhatsApp in-chat reminder
- Notify staff via email

### 7. Order Confirmation Safeguards

- **Incomplete Items Block**: Cannot confirm if any items need clarification
- **Cancel Clarification**: "No" asks whether to skip item or cancel order
- **Atomic Operations**: Database locks prevent race conditions

---

## 🔌 API Endpoints

### POST /webhook

Main endpoint for processing WhatsApp messages.

**Request:**
```json
{
  "sender_id": "971501234567",
  "customer_name": "Ahmed Hassan",
  "text": "5kg tomatoes"
}
```

**Response (Matched):**
```json
{
  "status": "MATCHED",
  "items_processed": 1,
  "message_sent": true,
  "session_id": "uuid-here"
}
```

**Response (Needs Clarification):**
```json
{
  "status": "ASK_USER",
  "items_processed": 1,
  "message_sent": true,
  "session_id": "uuid-here"
}
```

### GET /health

Health check endpoint.

**Response:**
```json
{
  "status": "healthy",
  "timestamp": "2026-02-03T14:00:00.000Z"
}
```

### GET /

API information endpoint.

**Response:**
```json
{
  "name": "Jaleel Order Processing API",
  "version": "1.0.0",
  "docs": "/docs"
}
```

---

## 📱 Order Flow Examples

### Example 1: Simple Direct Order

```bash
# Step 1: User sends product with quantity
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "sender_id": "971501234567",
    "customer_name": "Ahmed",
    "text": "5kg roma tomatoes"
  }'

# Response: {"status": "MATCHED", "items_processed": 1}

# Step 2: User confirms
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "sender_id": "971501234567",
    "customer_name": "Ahmed",
    "text": "yes"
  }'

# Response: {"status": "confirmed", "items_saved": 1}
```

### Example 2: Order with Variant Selection

```bash
# Step 1: User sends product (multiple variants exist)
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "sender_id": "971501234567",
    "customer_name": "Ahmed",
    "text": "mango"
  }'

# Response: {"status": "ASK_USER", "items_processed": 1}
# WhatsApp: Shows numbered list of mango variants

# Step 2: User selects variant
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "sender_id": "971501234567",
    "customer_name": "Ahmed",
    "text": "1"
  }'

# Response: {"status": "asking_quantity"}
# WhatsApp: "How much Mango Alphonso do you need?"

# Step 3: User provides quantity
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "sender_id": "971501234567",
    "customer_name": "Ahmed",
    "text": "3 cartons"
  }'

# Response: {"status": "item_clarified"}

# Step 4: View order
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "sender_id": "971501234567",
    "customer_name": "Ahmed",
    "text": "done"
  }'

# Response: {"status": "awaiting_final_confirmation"}

# Step 5: Confirm
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "sender_id": "971501234567",
    "customer_name": "Ahmed",
    "text": "yes"
  }'

# Response: {"status": "confirmed", "items_saved": 1}
```

### Example 3: Multi-Product Order

```bash
# User sends multiple products
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "sender_id": "971501234567",
    "customer_name": "Ahmed",
    "text": "5kg tomatoes, 3 cartons orange, 2kg onions"
  }'

# Response: {"status": "ASK_USER", "items_processed": 3}
# System processes each item, asks for clarification if needed
```

### Example 4: Skip Item

```bash
# User wants to skip current item
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "sender_id": "971501234567",
    "customer_name": "Ahmed",
    "text": "skip"
  }'

# Response: {"status": "item_skipped"}
```

### Example 5: Cancel Order

```bash
# User says "no" during pending selection
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "sender_id": "971501234567",
    "customer_name": "Ahmed",
    "text": "no"
  }'

# Response: {"status": "clarify_cancel"}
# WhatsApp: "Type SKIP to skip this item, or CANCEL ORDER to cancel"

# User decides to cancel entire order
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "sender_id": "971501234567",
    "customer_name": "Ahmed",
    "text": "cancel order"
  }'

# Response: {"status": "cancelled"}
```

### Example 6: Incomplete Items Block

```bash
# User tries to confirm with incomplete items
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "sender_id": "971501234567",
    "customer_name": "Ahmed",
    "text": "yes"
  }'

# Response: {"status": "incomplete_items", "incomplete_count": 1}
# WhatsApp: "Cannot confirm yet! The following items still need your selection..."
```

---

## 📏 Business Logic Rules

### Product Matching (Jaleel Rules)

1. **Single Match with Quantity** → Auto-add to order
2. **Single Match without Quantity** → Ask for quantity
3. **Multiple Matches** → Present numbered options
4. **No Match** → Inform user, suggest alternatives
5. **Origin Specified** → Only show matching origins

### Status Codes

| Status | Description |
|--------|-------------|
| `MATCHED` | All items matched successfully |
| `ASK_USER` | Some items need clarification |
| `asking_quantity` | Waiting for quantity input |
| `item_clarified` | Quantity/variant resolved |
| `item_selected` | Variant selected, has quantity |
| `item_skipped` | Item removed from order |
| `awaiting_final_confirmation` | Order summary shown |
| `confirmed` | Order saved to database |
| `cancelled` | Order cancelled |
| `incomplete_items` | Cannot confirm - items need resolution |
| `clarify_cancel` | Asked user to choose skip vs cancel |
| `not_product` | Message was not a product order |
| `extraction_error` | AI failed to process message |

### Session Flow States

```
NEW_SESSION
    ↓
PROCESSING_ITEMS → ASK_USER (if clarification needed)
    ↓                  ↓
AWAITING_CONFIRMATION ←┘
    ↓
CONFIRMED / CANCELLED
```

---

## ⚠️ Error Handling

### AI Extraction Errors

If Gemini AI fails after 3 retries:

```json
{
  "status": "extraction_error",
  "message_sent": true,
  "error": "Request timeout"
}
```

WhatsApp message: "I'm having trouble processing your message. Please try again."

### Database Errors

Logged to console, returns 500 error:

```json
{
  "statusCode": 500,
  "message": "Internal server error"
}
```

### Invalid Selection

```json
{
  "status": "invalid_selection",
  "message_sent": true
}
```

WhatsApp message: "Invalid selection. Please choose 1-N or type SKIP."

---

## 🔒 Concurrency Safety

The system uses PostgreSQL row-level locking for:

- **Pending Selection Processing**: `FOR UPDATE` lock on session row
- **Order Confirmation**: Transaction with status check
- **Session Updates**: Atomic operations

This prevents race conditions when users send multiple messages quickly.

---

## 📊 Database Schema

### Sessions Table
```sql
- id: UUID (primary key)
- sender_id: TEXT
- customer_name: TEXT
- pending_selection: JSONB
- has_pending_items: BOOLEAN
- reminder_sent: BOOLEAN
- last_activity: TIMESTAMP
- created_at: TIMESTAMP
```

### Draft Orders Table
```sql
- id: UUID (primary key)
- session_id: UUID (foreign key)
- user_item: TEXT
- article_code: TEXT
- article_name: TEXT
- uom: TEXT
- quantity: TEXT
- price: TEXT
- status: TEXT (MATCHED, ASK_USER)
- clarification_question: TEXT
- options: JSONB
- created_at: TIMESTAMP
```

### Confirmed Orders Table
```sql
- id: UUID (primary key)
- name: TEXT
- contact_number: TEXT
- date: TEXT
- timestamp: TIMESTAMP
- article_code: TEXT
- article_name: TEXT
- uom: TEXT
- quantity: TEXT
- unit: TEXT
- comments: TEXT
- price: TEXT
- confidence_score: TEXT
```

---

## 🧪 Testing Checklist

Use these curl commands to verify all features:

```bash
# 1. Health check
curl https://jaleel-nestjs.fly.dev/health

# 2. Simple product
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{"sender_id": "test1", "text": "5kg tomatoes"}'

# 3. Product with variants
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{"sender_id": "test2", "text": "mango"}'

# 4. Select variant
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{"sender_id": "test2", "text": "1"}'

# 5. Skip item
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{"sender_id": "test3", "text": "apple"}'
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{"sender_id": "test3", "text": "skip"}'

# 6. Cancel order
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{"sender_id": "test4", "text": "banana"}'
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{"sender_id": "test4", "text": "cancel order"}'

# 7. Non-product message
curl -X POST https://jaleel-nestjs.fly.dev/webhook \
  -H "Content-Type: application/json" \
  -d '{"sender_id": "test5", "text": "hello"}'
```

---

## 📞 Support

For technical issues or feature requests, contact the development team.
