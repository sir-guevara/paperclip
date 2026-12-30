# Paperclip

Paperclip is a browser-based PDF editor for filling forms, adding text and signatures, editing form fields, merging documents, and compressing PDFs. PDF contents stay on the user's device.

## Development

Requires Bun and Node.js 20.19+ or 22.12+.

```sh
bun install
bun run dev
```

## Accounts

Signing in is optional. Accounts and sessions are stored in a local SQLite database at `.data/paperclip.sqlite`. Set `DATABASE_PATH` to change the location. Passwords are stored as scrypt hashes and session cookies are HTTP-only. Do not place the database in a public directory or a shared untrusted location.

```sh
bun run build
bun run preview
```
