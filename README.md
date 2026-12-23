# Lead Desk

Lead Desk collects enquiries from the contact forms on client websites, lists them for the sales and accounts teams, and emails the sales head a summary of the previous day's leads every morning.

## Requirements

- Node.js 22.13 or later (the app uses the built-in `node:sqlite` module)
- npm

No accounts, API keys or paid services are needed.

## Setup

```bash
npm install
npm run seed      # creates data/lead-desk.db with sample users and leads
```

Run the API and the web app in two terminals:

```bash
npm run server    # API on http://localhost:4000
npm run web       # web app on http://localhost:5173
```

Run the tests:

```bash
npm test
```

## Using the app

Sign in with an email and password. The seed script creates these users; they all share the sample password at the top of `server/seed.js`.

| User | Email | Role | Team |
|---|---|---|---|
| Asha Rao | asha@leaddesk.example | admin | sales |
| Ravi Menon | ravi@leaddesk.example | manager | sales |
| Meera Shah | meera@leaddesk.example | manager | accounts |
| Kabir Singh | kabir@leaddesk.example | member | sales |
| Neha Iyer | neha@leaddesk.example | member | accounts |

Signing in sets a signed, HTTP-only session cookie that lasts 12 hours. To set or change a user's password:

```bash
npm run set-password -- asha@leaddesk.example
```

Without a `SESSION_SECRET`, the local API makes a temporary one each time it starts, so a restart signs you out. To stay signed in, put `SESSION_SECRET=<at least 32 random characters>` in a `.env` file (ignored by git).

The "Enquiry form" page is the same form that is embedded on client websites.

Emails are not really sent. They are written to the `outbox` table, so you can see them with any SQLite viewer or with:

```bash
node -e "const {DatabaseSync}=require('node:sqlite');console.table(new DatabaseSync('data/lead-desk.db').prepare('select * from outbox order by id desc limit 10').all())"
```

## Project layout

```
server/
  app.js              routes
  db.js               database connection and migration runner
  migrate.js          applies pending migrations (npm run migrate)
  seed.js             sample data
  set-password.js     sets a user's password (npm run set-password)
  lib/access.js       who can see which leads
  lib/digest.js       daily lead summary
  lib/ist.js          India (IST) date helpers
  lib/mailer.js       email sending
  lib/password.js     password hashing
  lib/secret.js       shared-secret check for the scheduler
  lib/session.js      signed session tokens and cookie
  migrations/         SQL migrations, applied in name order
web/src/              React app
test/                 tests (node:test)
```

## Database changes

Add a new numbered file to `server/migrations/`. The runner records each applied file in `schema_migrations` and never runs it again, so a migration that has already run in production must not be edited.

## Production

- The API runs on AWS Lambda in the Mumbai region (ap-south-1), so the server clock is in IST.
- Lambda runs several copies of the API at the same time and routes each request to any of them. Copies that sit idle are frozen and later shut down.
- The database is a hosted SQLite service. Every query is a network round trip of about 10 ms.
- A scheduler calls `POST /api/internal/digest` every day at 9:00 AM IST. It must send the header `Authorization: Bearer <secret>`, where the secret matches the API's `DIGEST_SECRET` environment variable. If `DIGEST_SECRET` is not set, every call is refused.
- `SESSION_SECRET` must be set to the same random value (at least 32 characters) on every copy of the API. The API will not start on Lambda without it. Changing it signs everyone out.
- Users have no password until one is set with `npm run set-password`, and cannot sign in before that.
- The enquiry form is embedded on several client websites. Mobile users on slow connections often tap Send more than once.
- Migrations `001` to `003` have all been applied in production.
