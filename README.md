# 6709618190 - LabLend API

Back-end API for borrowing and returning lab equipment (DTI300 Back-end exam).
Built with Node.js, Express 5 and PostgreSQL.

## Requirements

- Node.js 24 (tested with v24.14.0)
- PostgreSQL 17 (tested on Windows with pgAdmin)

## Install and run

1. Clone and install packages

   ```bash
   git clone https://github.com/NewmoodLev/6709618190.git
   cd 6709618190
   npm install
   ```

2. Create an empty database called `lablend` (pgAdmin: right click Databases > Create > Database, or with psql)

   ```bash
   psql -U postgres -c "CREATE DATABASE lablend;"
   ```

3. Copy `.env.example` to `.env` and fill in the real values

   ```bash
   cp .env.example .env
   ```

   | Variable | Description |
   |---|---|
   | `DATABASE_URL` | PostgreSQL connection URL, e.g. `postgres://postgres:your_password@localhost:5432/lablend`. If the password has special characters (`@ : / ; ^` ...) they must be URL-encoded. |
   | `JWT_SECRET` | Secret used to sign tokens. Use a long random value, e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
   | `JWT_EXPIRES_IN` | Token lifetime (default `1h`) |
   | `PORT` | Server port (default `3000`) |

4. Create the tables and seed data (one command, can be run again any time to start from zero)

   ```bash
   npm run db:reset
   ```

   This runs `db/schema.sql` (drop and create all tables) and `db/seed.js` in one transaction.

5. Start the server

   ```bash
   npm run dev     # restarts on file changes
   npm start       # normal start
   ```

   The API runs on `http://localhost:3000`.

6. Run the tests

   ```bash
   npm test
   ```

   **Note:** the tests use the same `lablend` database and reset it (same as `npm run db:reset`) at the start of each test file, so any data you added by hand will be removed.

## Test accounts (from the seed)

| Role | Email | Password |
|---|---|---|
| admin | admin@lablend.local | admin1234 |
| member | member1@lablend.local | member1234 |
| member | member2@lablend.local | member1234 |

Seed equipment:

| id | name | category | total_qty |
|---|---|---|---|
| 1 | Raspberry Pi 4 | board | 5 |
| 2 | Multimeter | measurement | 4 |
| 3 | Arduino Uno | board | 10 |
| 4 | Breadboard | component | 15 |
| 5 | Oscilloscope | measurement | 2 |

## Project structure

```
db/schema.sql            tables and constraints
db/seed.js               seed users and equipment
scripts/db-reset.js      npm run db:reset
src/server.js            start the server
src/app.js               express app, routes, 404 and error handler
src/db.js                PostgreSQL connection pool
src/middleware/auth.js   requireAuth (JWT) and requireRole
src/routes/auth.js       POST /auth/register, POST /auth/login
src/routes/equipment.js  GET /equipment, POST /equipment
src/routes/borrows.js    POST /borrows, PATCH /borrows/:id/return
tests/helpers.js         resetDb, login and functions that read data from the DB
tests/auth.test.js       register and login (case 11, 12, 13)
tests/equipment.test.js  GET and POST /equipment (case 3, 4)
tests/borrows.test.js    borrow, return and concurrency (case 1, 2, 5-10)
```

## Why Express

- It is the framework I know best, so I can explain and change the code by myself in the live exam.
- Middleware fits the auth rules well: `requireAuth` and `requireRole('admin')` are added per route, which makes the check order easy to see.
- Express 5 sends errors from async handlers to the error handler automatically, so no extra try/catch wrapper is needed.
- I use `pg` directly (no ORM) so the SQL for transactions and row locks is written by hand and is easy to explain.

## Assumptions

- **due_date format:** `YYYY-MM-DD` only (e.g. `2026-12-15`). Other formats or dates that do not exist (e.g. `2026-02-30`) return 400.
- **Counting days:** calendar days in Thai time (`Asia/Bangkok`, UTC+7). The borrow date is today in Bangkok time. `due_date` must be 1 to 14 days after today, so today or earlier is 400, today + 14 is allowed, today + 15 is 400.
- **Register with `role`:** if the body contains a `role` field (any value), the API returns **400** and no account is created. New accounts are always `member`.
- **Check order:** 401 -> 400 -> 404 -> 403 -> 409, as in the brief.
- **Two 409 cases at once:** when borrowing, out of stock is checked before the 3 item limit (the same order as in the business rules). Both return 409 with a different error message.
- **Borrow limit:** at most 3 records with status `borrowed` per user. It applies to admin too.
- **Token:** JWT (HS256) with `id` and `role`, valid for 1 hour. A token of a user that no longer exists in the database (e.g. after `db:reset`) gets 401 on POST /borrows.
- **GET /equipment filters:** `available=true` means `available_qty > 0`, `available=false` means `available_qty = 0`, any other value is 400. With more than one filter, all of them must match.
- **Login:** a wrong email and a wrong password return the same message.

## Concurrent requests

Each borrow and return runs in one transaction and uses row locks (`SELECT ... FOR UPDATE`):

- **Borrow:** lock the user row first, then the equipment row. Two borrows by the same user wait for each other, so the 3 item count is always correct. Two borrows of the same equipment wait for each other, so stock cannot go below 0.
- **Return:** lock the borrow record. A second return of the same record waits, then sees `status = 'returned'` and gets 409, so stock is only added once.
- There is also a database CHECK `0 <= available_qty <= total_qty` as a last safety net.

## ER Diagram

```mermaid
erDiagram
    users ||--o{ borrow_records : "borrows"
    equipment ||--o{ borrow_records : "is borrowed in"

    users {
        int id PK
        varchar email UK "NOT NULL, not empty"
        text password_hash "NOT NULL"
        varchar name "NOT NULL"
        varchar role "member or admin"
        timestamptz created_at
    }

    equipment {
        int id PK
        varchar name "NOT NULL, not empty"
        varchar category
        int total_qty "NOT NULL"
        int available_qty "0 <= available_qty <= total_qty"
        timestamptz created_at
    }

    borrow_records {
        int id PK
        int user_id FK "references users.id"
        int equipment_id FK "references equipment.id"
        timestamptz borrowed_at
        date due_date "NOT NULL"
        timestamptz returned_at "NULL until returned"
        varchar status "borrowed or returned"
    }
```

## API Summary

All request and response bodies are JSON. Protected endpoints need the header `Authorization: Bearer <token>`.
Every error response has the form `{ "error": "message" }`.

| Method | Path | Who | Success | Errors |
|---|---|---|---|---|
| POST | /auth/register | anyone | 201 | 400, 409 |
| POST | /auth/login | anyone | 200 | 400, 401 |
| GET | /equipment | logged in | 200 | 400, 401 |
| POST | /equipment | admin | 201 | 400, 401, 403 |
| POST | /borrows | member, admin | 201 | 400, 401, 404, 409 |
| PATCH | /borrows/:id/return | owner or admin | 200 | 400, 401, 403, 404, 409 |

Any other path returns `404 { "error": "Not found" }`. A body that is not valid JSON returns `400 { "error": "Invalid JSON body" }`. Server errors return `500 { "error": "Internal server error" }` without a stack trace.

### POST /auth/register

Request

```json
{ "email": "student@test.com", "password": "password123", "name": "Student" }
```

Response 201

```json
{ "id": 4, "email": "student@test.com", "name": "Student", "role": "member", "created_at": "2026-12-09T07:11:29.135Z" }
```

| Status | When | error |
|---|---|---|
| 400 | body has `role` | `role cannot be set when registering` |
| 400 | bad email (max 255) | `Invalid email` |
| 400 | password shorter than 8 | `Password must be at least 8 characters` |
| 400 | name missing or longer than 100 | `Name is required (max 100 characters)` |
| 409 | email already used | `Email already registered` |

### POST /auth/login

Request

```json
{ "email": "member1@lablend.local", "password": "member1234" }
```

Response 200

```json
{ "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..." }
```

| Status | When | error |
|---|---|---|
| 400 | email or password missing | `Email and password are required` |
| 401 | wrong email or wrong password | `Invalid email or password` |

### GET /equipment

Query (optional): `category=<text>`, `available=true|false`

Request: `GET /equipment?category=board&available=true`

Response 200

```json
[
  { "id": 1, "name": "Raspberry Pi 4", "category": "board", "total_qty": 5, "available_qty": 5, "created_at": "2026-12-09T07:11:28.365Z" },
  { "id": 3, "name": "Arduino Uno", "category": "board", "total_qty": 10, "available_qty": 10, "created_at": "2026-12-09T07:11:28.365Z" }
]
```

| Status | When | error |
|---|---|---|
| 401 | no token | `Missing token` |
| 401 | bad or expired token | `Invalid or expired token` |
| 400 | `category` is empty | `category must not be empty` |
| 400 | `available` is not true/false | `available must be true or false` |

### POST /equipment (admin)

Request

```json
{ "name": "ESP32 DevKit", "category": "board", "total_qty": 6 }
```

`category` is optional. `available_qty` is set to `total_qty`.

Response 201

```json
{ "id": 6, "name": "ESP32 DevKit", "category": "board", "total_qty": 6, "available_qty": 6, "created_at": "2026-12-09T07:11:29.271Z" }
```

| Status | When | error |
|---|---|---|
| 401 | no token / bad token | `Missing token` / `Invalid or expired token` |
| 400 | name missing or longer than 100 | `name is required (max 100 characters)` |
| 400 | category empty or longer than 50 | `category must be a non-empty string (max 50 characters)` |
| 400 | total_qty not a positive integer | `total_qty must be a positive integer` |
| 403 | user is not admin | `Forbidden` |

### POST /borrows

Request

```json
{ "equipment_id": 1, "due_date": "2026-12-16" }
```

Response 201 (the borrow ID is `id`)

```json
{ "id": 1, "user_id": 2, "equipment_id": 1, "borrowed_at": "2026-12-09T07:11:29.288Z", "due_date": "2026-12-16", "returned_at": null, "status": "borrowed" }
```

| Status | When | error |
|---|---|---|
| 401 | no token / bad token / user no longer exists | `Missing token` / `Invalid or expired token` |
| 400 | equipment_id missing or not a positive integer | `equipment_id must be a positive integer` |
| 400 | due_date missing or not a real YYYY-MM-DD date | `due_date must be a valid date in YYYY-MM-DD format` |
| 400 | due_date not 1 to 14 days after today | `due_date must be 1 to 14 days after the borrow date` |
| 404 | equipment does not exist | `Equipment not found` |
| 409 | available_qty is 0 | `Equipment is out of stock` |
| 409 | user already has 3 unreturned borrows | `Borrow limit reached (max 3 unreturned items)` |

### PATCH /borrows/:id/return

No body. Request: `PATCH /borrows/1/return`

Response 200

```json
{ "id": 1, "user_id": 2, "equipment_id": 1, "borrowed_at": "2026-12-09T07:11:29.288Z", "due_date": "2026-12-16", "returned_at": "2026-12-09T07:11:29.295Z", "status": "returned" }
```

| Status | When | error |
|---|---|---|
| 401 | no token / bad token | `Missing token` / `Invalid or expired token` |
| 400 | id is not a positive integer | `Invalid borrow id` |
| 404 | borrow record does not exist | `Borrow record not found` |
| 403 | member returns someone else's record | `You can only return your own borrows` |
| 409 | record is already returned | `This borrow has already been returned` |

## Testing

Tests use the Node.js built-in test runner (`node:test`) with `supertest`, which sends requests straight to the Express app without opening a port.

- `npm test` runs `node --test --test-concurrency=1`, so the test files run one at a time and do not share data in the database.
- Each test file resets the database in `before()` and closes the pool in `after()`, so the tests can be run again any time.
- Each test checks the status code, the response body and the data in the database (e.g. `available_qty` and `borrow_records` after borrow and return).
- Tests that count things use their own user and equipment, and `due_date` is calculated from today, so the tests do not break on another day.
- Concurrency tests send 2 requests at the same time with `Promise.all`: 2 borrows when stock is 1, 2 borrows that would go over the 3 item limit, and 2 returns of the same record.

### Required test cases

| # | Case | Expected | File | Test name |
|---|---|---|---|---|
| 1 | Borrow succeeds | 201, stock -1 | borrows.test.js | case 1: borrow succeeds -> 201 and stock -1 |
| 2 | Borrow out of stock | 409, stock not negative | borrows.test.js | case 2: borrow equipment that is out of stock -> 409 and stock is not negative |
| 3 | No token | 401 | equipment.test.js | case 3: no token on a protected endpoint -> 401 |
| 4 | Member calls POST /equipment | 403 | equipment.test.js | case 4: member calls POST /equipment -> 403 and nothing is added |
| 5 | Missing or bad data | 400 | borrows.test.js | case 5: POST /borrows without equipment_id or with bad data -> 400 and nothing changes |
| 6 | Return twice | 409, stock not added twice | borrows.test.js | case 6: return the same borrow twice -> 409 and stock does not go up twice |
| 7 | Return succeeds | 200, stock +1 | borrows.test.js | case 7: return succeeds -> 200 and stock +1 |
| 8 | Member returns someone else's record | 403 | borrows.test.js | case 8: member returns someone else's borrow -> 403 |
| 9 | Borrow over the limit | 409 | borrows.test.js | case 9: borrow more than 3 unreturned items -> 409 |
| 10 | due_date more than 14 days | 400 | borrows.test.js | case 10: due_date more than 14 days -> 400 |
| 11 | Register with existing email | 409 | auth.test.js | case 11: register with an existing email -> 409 |
| 12 | Login with wrong password | 401 | auth.test.js | case 12: login with a wrong password -> 401 |
| 13 | Register with role admin | 400 | auth.test.js | case 13: register sending role admin -> 400 and no account is created |

### Test results

`npm test` on 2026-12-09 (Windows 11, Node.js v24.14.0, PostgreSQL 17):

```
✔ register succeeds -> 201, role member, no password_hash in response (314.9281ms)
✔ case 11: register with an existing email -> 409 (109.6994ms)
✔ case 13: register sending role admin -> 400 and no account is created (4.4946ms)
✔ register with bad email, short password or no name -> 400 (8.1274ms)
✔ register with a bad email domain (a@b..c, a@.b.c, a@b) -> 400 (10.7015ms)
✔ login succeeds -> 200 and a token that expires (63.0617ms)
✔ case 12: login with a wrong password -> 401 (57.8732ms)
✔ login with an unknown email -> 401 with the same message as a wrong password (3.062ms)
✔ login without a password -> 400 (2.1979ms)
✔ case 1: borrow succeeds -> 201 and stock -1 (504.7465ms)
✔ case 2: borrow equipment that is out of stock -> 409 and stock is not negative (5.4976ms)
✔ POST /borrows without a token -> 401 (3.5131ms)
✔ case 5: POST /borrows without equipment_id or with bad data -> 400 and nothing changes (12.9449ms)
✔ case 10: due_date more than 14 days -> 400 (4.2909ms)
✔ due_date today or in the past -> 400, exactly 1 and 14 days -> 201 (130.3925ms)
✔ equipment that does not exist -> 404 (4.4647ms)
✔ checks 400 before 404 (bad due_date and unknown equipment) (3.9181ms)
✔ case 9: borrow more than 3 unreturned items -> 409 (22.0345ms)
✔ the borrow limit also applies to admin (21.2528ms)
✔ token of a user that no longer exists -> 401 (119.0339ms)
✔ case 7: return succeeds -> 200 and stock +1 (127.4191ms)
✔ case 6: return the same borrow twice -> 409 and stock does not go up twice (123.964ms)
✔ case 8: member returns someone else's borrow -> 403 (237.2674ms)
✔ admin returns another user's borrow -> 200 (122.9645ms)
✔ checks 403 before 409 (other member on a returned borrow) (239.6195ms)
✔ return with a borrow id that does not exist -> 404 (3.0054ms)
✔ return with a malformed id -> 400 (4.1826ms)
✔ return without a token -> 401 (2.3348ms)
✔ concurrency: 2 borrows at once when stock is 1 -> one 201, one 409, stock 0 (318.437ms)
✔ concurrency: one user with 2 borrows sends 2 more at once -> only 3 unreturned (138.1789ms)
✔ concurrency: 2 returns of the same borrow at once -> one 200, one 409, stock +1 only (124.0736ms)
✔ case 3: no token on a protected endpoint -> 401 (400.9269ms)
✔ invalid, expired or forged token -> 401 (8.3883ms)
✔ list all equipment -> 200 (4.2529ms)
✔ filter by category and available=true together (4.2131ms)
✔ invalid available value -> 400 (2.7865ms)
✔ case 4: member calls POST /equipment -> 403 and nothing is added (4.0081ms)
✔ POST /equipment without a token -> 401 (2.7182ms)
✔ admin with invalid body -> 400 (6.8195ms)
✔ admin adds equipment -> 201 and available_qty starts at total_qty (4.4823ms)
ℹ tests 40
ℹ suites 0
ℹ pass 40
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 4432.9528
```
