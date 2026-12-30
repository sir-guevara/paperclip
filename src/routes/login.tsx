import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { KeyRound, LoaderCircle, Mail } from "lucide-react";
import { login, register } from "@/lib/auth";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "Sign in — Paperclip" },
      { name: "description", content: "Sign in or create a Paperclip account." },
    ],
  }),
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (creating) await register({ data: { email, password } });
      else await login({ data: { email, password } });
      await navigate({ to: "/" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[calc(100vh-10rem)] max-w-6xl items-center justify-center px-4 py-12">
      <section className="w-full max-w-md rounded-xl border border-border bg-card p-7 shadow-sheet sm:p-9">
        <Link to="/" className="text-sm font-semibold text-primary hover:underline">
          ← Back to Paperclip
        </Link>
        <h1 className="mt-6 text-3xl font-semibold">
          {creating ? "Create your account" : "Welcome back"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {creating
            ? "Set up an account to sign in on this device."
            : "Sign in to your Paperclip account."}
        </p>
        <form className="mt-7 space-y-4" onSubmit={(event) => void submit(event)}>
          <label className="block text-sm font-medium" htmlFor="email">
            Email
            <span className="relative mt-1.5 block">
              <Mail className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" />
              <input
                id="email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </span>
          </label>
          <label className="block text-sm font-medium" htmlFor="password">
            Password
            <span className="relative mt-1.5 block">
              <KeyRound className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" />
              <input
                id="password"
                type="password"
                autoComplete={creating ? "new-password" : "current-password"}
                required
                minLength={8}
                maxLength={128}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </span>
            {creating && (
              <span className="mt-1 block text-xs text-muted-foreground">
                Use at least 8 characters.
              </span>
            )}
          </label>
          {error && (
            <p
              role="alert"
              className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {error}
            </p>
          )}
          <button
            disabled={busy}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            {busy && <LoaderCircle className="size-4 animate-spin" />}
            {creating ? "Create account" : "Sign in"}
          </button>
        </form>
        <p className="mt-5 text-center text-sm text-muted-foreground">
          {creating ? "Already have an account? " : "New to Paperclip? "}
          <button
            className="font-semibold text-primary hover:underline"
            onClick={() => {
              setCreating(!creating);
              setError("");
            }}
          >
            {creating ? "Sign in" : "Create an account"}
          </button>
        </p>
        <p className="mt-6 border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">
          Your account is stored in this app's SQLite database. PDF files continue to stay in your
          browser.
        </p>
      </section>
    </main>
  );
}
