import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader, setResponseHeader } from "@tanstack/react-start/server";
import initSqlJs from "sql.js/dist/sql-asm.js";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";

export type User = { id: number; email: string; createdAt: string };
type Store = { db: import("sql.js").Database; flush: () => Promise<void> };

let storePromise: Promise<Store> | undefined;
async function getStore(): Promise<Store> {
  storePromise ??= (async () => {
    const SQL = await initSqlJs();
    const path = process.env["DATABASE_PATH"] ?? join(process.cwd(), ".data", "paperclip.sqlite");
    await mkdir(dirname(path), { recursive: true });
    let db: import("sql.js").Database;
    try {
      db = new SQL.Database(await readFile(path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      db = new SQL.Database();
    }
    db.run(`CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL
    );`);
    let writeQueue = Promise.resolve();
    const flush = () => {
      const snapshot = Buffer.from(db.export());
      writeQueue = writeQueue
        .catch(() => undefined)
        .then(() => writeFile(path, snapshot, { mode: 0o600 }));
      return writeQueue;
    };
    await flush();
    return { db, flush };
  })();
  return storePromise;
}

function one<T>(
  db: import("sql.js").Database,
  sql: string,
  values: (string | number)[] = [],
): T | undefined {
  const result = db.exec(sql, values);
  const row = result[0]?.values[0];
  if (!row) return undefined;
  return Object.fromEntries(result[0]!.columns.map((column, index) => [column, row[index]])) as T;
}

function cookieValue(): string | undefined {
  const cookie = getRequestHeader("cookie") ?? "";
  return cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("paperclip_session="))
    ?.slice("paperclip_session=".length);
}

function setSessionCookie(value: string, maxAge: number) {
  const secure =
    getRequestHeader("x-forwarded-proto") === "https" || process.env["NODE_ENV"] === "production";
  setResponseHeader(
    "Set-Cookie",
    `paperclip_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`,
  );
}

async function currentUser(): Promise<User | null> {
  const token = cookieValue();
  if (!token) return null;
  const store = await getStore();
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const user = one<{ id: number; email: string; created_at: string }>(
    store.db,
    `SELECT users.id, users.email, users.created_at FROM sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
    [tokenHash, new Date().toISOString()],
  );
  return user ? { id: user.id, email: user.email, createdAt: user.created_at } : null;
}

async function issueSession(userId: number) {
  const store = await getStore();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  store.db.run("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)", [
    createHash("sha256").update(token).digest("hex"),
    userId,
    expiresAt,
  ]);
  await store.flush();
  setSessionCookie(token, 30 * 24 * 60 * 60);
}

const credentials = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
});

export const getCurrentUser = createServerFn({ method: "GET" }).handler(currentUser);

export const register = createServerFn({ method: "POST" })
  .validator(credentials)
  .handler(async ({ data }) => {
    const email = data.email.toLowerCase();
    const store = await getStore();
    if (one<{ id: number }>(store.db, "SELECT id FROM users WHERE email = ?", [email])) {
      throw new Error("An account with this email already exists.");
    }
    const salt = randomBytes(16).toString("hex");
    const hash = scryptSync(data.password, salt, 64).toString("hex");
    store.db.run(
      "INSERT INTO users(email, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?)",
      [email, salt, hash, new Date().toISOString()],
    );
    const user = one<{ id: number; email: string; created_at: string }>(
      store.db,
      "SELECT id, email, created_at FROM users WHERE email = ?",
      [email],
    );
    if (!user) throw new Error("Could not create account.");
    await issueSession(user.id);
    return { id: user.id, email: user.email, createdAt: user.created_at } satisfies User;
  });

export const login = createServerFn({ method: "POST" })
  .validator(credentials)
  .handler(async ({ data }) => {
    const store = await getStore();
    const user = one<{
      id: number;
      email: string;
      password_salt: string;
      password_hash: string;
      created_at: string;
    }>(
      store.db,
      "SELECT id, email, password_salt, password_hash, created_at FROM users WHERE email = ?",
      [data.email.toLowerCase()],
    );
    const candidate = scryptSync(data.password, user?.password_salt ?? "invalid-account-salt", 64);
    const expected = Buffer.from(user?.password_hash ?? "0".repeat(128), "hex");
    if (!user || expected.length !== candidate.length || !timingSafeEqual(candidate, expected)) {
      throw new Error("Email or password is incorrect.");
    }
    await issueSession(user.id);
    return { id: user.id, email: user.email, createdAt: user.created_at } satisfies User;
  });

export const logout = createServerFn({ method: "POST" }).handler(async () => {
  const token = cookieValue();
  if (token) {
    const store = await getStore();
    store.db.run("DELETE FROM sessions WHERE token_hash = ?", [
      createHash("sha256").update(token).digest("hex"),
    ]);
    await store.flush();
  }
  setSessionCookie("", 0);
  return { success: true };
});
