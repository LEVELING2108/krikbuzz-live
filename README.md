# Krikbuzz Live

Live cricket match centre: ball-by-ball updates, over predictions, a leaderboard, fan chat and "Ask the match".

## Run locally

Needs Node.js 22.12 or newer and Docker.

Start Postgres:

```sh
docker compose up -d --wait
```

Copy `.env.example` to `.env` and set:

```
DATABASE_URL=postgres://krikbuzz@127.0.0.1:5442/krikbuzz
JWT_SECRET=<at least 32 random characters>
SEED_ADMIN_PASSWORD=<8 or more characters>
SEED_FAN_PASSWORD=<8 or more characters>
```

To make a `JWT_SECRET`:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

API, on http://localhost:3000:

```sh
cd server
npm install
npm run migrate
npm run seed
npm run dev
```

`npm run seed` creates `admin@example.com`, `fan1@example.com` and `fan2@example.com` with the passwords from `.env`.

Web client, in a second terminal:

```sh
cd web
npm install
npm run dev
```

## Test

The tests need the local Postgres running. Each test file uses its own temporary schema.

```sh
cd server
npm test
```
