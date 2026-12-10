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
   cp .env.example .env        # macOS / Linux / Git Bash
   copy .env.example .env      # Windows cmd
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

   The API runs on `http://localhost:3000` (or the `PORT` in `.env`). If `JWT_SECRET` or `DATABASE_URL` is not set, the server does not start and prints which variable is missing.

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
.env.example             environment variables (no real values)
AI_DISCLOSURE.md         how AI was used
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
- **Token:** JWT (HS256) with `id` and `role`. Lifetime is `JWT_EXPIRES_IN` (default `1h`). On every protected request `requireAuth` reads the user from the database: a token of a user that no longer exists gets 401, and the role from the database is used (not the role in the token), so a role change works right away.
- **GET /equipment filters:** `available=true` means `available_qty > 0`, `available=false` means `available_qty = 0`, any other value is 400. With more than one filter, all of them must match.
- **Email:** spaces at the start and end are trimmed on register and login. Upper and lower case are kept as sent, so `Member1@LabLend.local` and `member1@lablend.local` are different emails (login with the wrong case gets 401). Format check: `/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/` and max 255 characters. The domain must have at least one dot and no empty parts, so `a@b`, `a@b..c` and `a@.b.c` are 400. A full RFC 5322 check is not done; this follows the OWASP advice to do a simple format check with a length limit.
- **Login:** a wrong email and a wrong password return the same message.
- **Login rate limit:** at most 10 failed logins (a 400 or 401 response from POST /auth/login) per 15 minutes per IP. Successful logins are not counted. After that, every login from that IP, even with the right password, gets 429 until the 15 minutes are over. The count is kept in memory, so restarting the server resets it. Only POST /auth/login is limited.
- **Response headers:** the `X-Powered-By: Express` header is turned off (`app.disable('x-powered-by')`), so responses do not show which framework the API uses.

## Concurrent requests

Each borrow and return runs in one transaction and uses row locks (`SELECT ... FOR UPDATE`):

- **Borrow:** lock the user row first, then the equipment row. Two borrows by the same user wait for each other, so the 3 item count is always correct. Two borrows of the same equipment wait for each other, so stock cannot go below 0.
- **Return:** lock the borrow record. A second return of the same record waits, then sees `status = 'returned'` and gets 409, so stock is only added once.
- There is also a database CHECK `0 <= available_qty <= total_qty` as a last safety net.

## Known limitations

- bcrypt only uses the first 72 bytes of a password.
- There is no logout: a token stays valid until it expires, unless the user is deleted.
- The login rate limit counts by IP in the memory of one server. With more than one server each one counts on its own (a shared store such as Redis would be needed), and behind a proxy Express must be told to trust it (`app.set('trust proxy', ...)`), otherwise every user is seen as the proxy's IP.
- The concurrency tests send real overlapping requests, but a passing test cannot prove 100% that there is no race condition. The row locks and the CHECK constraint are what protect the data.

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
| POST | /auth/login | anyone | 200 | 400, 401, 429 |
| GET | /equipment | logged in | 200 | 400, 401 |
| POST | /equipment | admin | 201 | 400, 401, 403 |
| POST | /borrows | member, admin | 201 | 400, 401, 404, 409 |
| PATCH | /borrows/:id/return | owner or admin | 200 | 400, 401, 403, 404, 409 |

Any other path returns `404 { "error": "Not found" }`. A body that is not valid JSON returns `400 { "error": "Invalid JSON body" }`. A JSON body larger than 100kb returns `413 { "error": "Request body too large" }`. Server errors return `500 { "error": "Internal server error" }` without a stack trace. On every protected endpoint, a token of a user that no longer exists gets `401 { "error": "Invalid or expired token" }`.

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
| 400 | email missing, longer than 255, no dot in the domain or an empty domain part (`a@b`, `a@b..c`) | `Invalid email` |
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
| 429 | more than 10 failed logins from the same IP in 15 minutes | `Too many login attempts, try again later` |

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

Tests use the Node.js built-in test runner (`node:test`) with `supertest`. `auth` and `equipment` tests pass the Express app to supertest directly. `borrows.test.js` starts one server with `app.listen(0)` (a free port) so concurrent requests really overlap.

- `npm test` runs `node --test --test-concurrency=1`, so the test files run one at a time. They use the same database, and each file resets it first, so they do not affect each other.
- Each test file resets the database in `before()` and closes the pool in `after()`, so the tests can be run again any time.
- Each test checks the status code, the response body and the data in the database (e.g. `available_qty` and `borrow_records` after borrow and return).
- Most borrow and return tests make their own user (`createMember`) and equipment (`createEquipment`). Case 1, case 2, case 9 and the admin limit test use the seed accounts and equipment, but each of them uses a different user or item, so they do not affect each other.
- `due_date` is calculated from today in Bangkok time, so the tests do not break on another day.
- The rate limit test is the last test in `auth.test.js`. Each test file runs in its own process, so the in-memory login counter starts from zero in every file and every run.
- Concurrency tests send requests at the same time with `Promise.all` to one running server, after opening the DB connections first, so the requests really overlap:
  - 10 users borrow an item with stock 1: one 201, nine 409, stock 0
  - one user sends 10 borrows of different items: only 3 succeed
  - 2 returns of the same record: one 200, one 409, stock +1 only
- Each lock was checked by removing its `FOR UPDATE` and running the concurrency tests 5 times: without the user lock the limit test fails, without the equipment lock the stock test fails, without the borrow record lock the double return test fails.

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

`npm test` on 2026-12-10 (Windows 11, Node.js v24.14.0, PostgreSQL 17):

```
✔ register succeeds -> 201, role member, no password_hash in response (552.4818ms)
✔ case 11: register with an existing email -> 409 (116.2149ms)
✔ case 13: register sending role admin -> 400 and no account is created (3.8711ms)
✔ register with bad email, short password or no name -> 400 (9.7351ms)
✔ register with a bad email domain (a@b..c, a@.b.c, a@b) -> 400 (12.2092ms)
✔ login succeeds -> 200 and a token that expires (59.5279ms)
✔ case 12: login with a wrong password -> 401 (56.2064ms)
✔ login with an unknown email -> 401 with the same message as a wrong password (56.6302ms)
✔ login without a password -> 400 (2.9836ms)
✔ login with a body larger than 100kb -> 413 (5.814ms)
✔ more than 10 failed logins -> 429, even with the right password (408.9181ms)
✔ case 1: borrow succeeds -> 201 and stock -1 (445.9233ms)
✔ case 2: borrow equipment that is out of stock -> 409 and stock is not negative (5.5442ms)
✔ POST /borrows without a token -> 401 (2.9914ms)
✔ case 5: POST /borrows without equipment_id or with bad data -> 400 and nothing changes (16.0303ms)
✔ case 10: due_date more than 14 days -> 400 (3.3561ms)
✔ due_date today or in the past -> 400, exactly 1 and 14 days -> 201 (124.9668ms)
✔ equipment that does not exist -> 404 (2.9589ms)
✔ checks 400 before 404 (bad due_date and unknown equipment) (2.342ms)
✔ case 9: borrow more than 3 unreturned items -> 409 (22.5294ms)
✔ the borrow limit also applies to admin (16.7551ms)
✔ token of a user that no longer exists -> 401 (116.0668ms)
✔ case 7: return succeeds -> 200 and stock +1 (121.7753ms)
✔ case 6: return the same borrow twice -> 409 and stock does not go up twice (121.2578ms)
✔ case 8: member returns someone else's borrow -> 403 (230.7362ms)
✔ admin returns another user's borrow -> 200 (119.6301ms)
✔ checks 403 before 409 (other member on a returned borrow) (228.0209ms)
✔ return with a borrow id that does not exist -> 404 (1.9949ms)
✔ return with a malformed id -> 400 (3.5713ms)
✔ return without a token -> 401 (2.1219ms)
✔ concurrency: 10 users borrow at once when stock is 1 -> one 201, nine 409, stock 0 (1306.0748ms)
✔ concurrency: one user sends 10 borrows of different items at once -> only 3 succeed (152.5078ms)
✔ concurrency: 2 returns of the same borrow at once -> one 200, one 409, stock +1 only (121.3288ms)
✔ case 3: no token on a protected endpoint -> 401 (386.3804ms)
✔ invalid, expired or forged token -> 401 (10.1272ms)
✔ list all equipment -> 200 (4.7059ms)
✔ response does not have the x-powered-by header (3.6817ms)
✔ filter by category and available=true together (6.246ms)
✔ invalid available value -> 400 (3.8689ms)
✔ case 4: member calls POST /equipment -> 403 and nothing is added (4.5163ms)
✔ POST /equipment without a token -> 401 (2.4491ms)
✔ admin with invalid body -> 400 (8.6485ms)
✔ admin adds equipment -> 201 and available_qty starts at total_qty (4.3018ms)
✔ token of a user that no longer exists -> GET /equipment 401 (123.8864ms)
✔ role changed to admin in the DB -> the same token can POST /equipment (201) (116.2341ms)
ℹ tests 45
ℹ suites 0
ℹ pass 45
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 6431.8549
```

## AI use

AI tools were used while building this project. Details (tools, example prompts, what was used and how it was checked) are in [AI_DISCLOSURE.md](AI_DISCLOSURE.md).
