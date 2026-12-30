import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Combine, LogOut, Minimize2, PenLine, TextCursorInput, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { getCurrentUser, logout, type User } from "@/lib/auth";
import { DocBar } from "./DocBar";
import { useWorkspace } from "./Workspace";

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <svg viewBox="0 0 24 24" className="size-7" aria-hidden="true">
        <path
          d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.19 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"
          fill="none"
          stroke="#ff4054"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span
        className={cn(
          "text-xl leading-none font-bold tracking-tight",
          compact && "hidden xl:inline",
        )}
      >
        Paperclip
      </span>
    </span>
  );
}

const links = [
  { to: "/edit", label: "Edit & Sign", icon: PenLine },
  { to: "/fields", label: "Form Fields", icon: TextCursorInput },
  { to: "/merge", label: "Merge", icon: Combine },
  { to: "/compress", label: "Compress", icon: Minimize2 },
] as const;

export function SiteHeader() {
  const { doc } = useWorkspace();
  const [user, setUser] = useState<User | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    void getCurrentUser()
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoaded(true));
  }, []);
  return (
    <header className="sticky top-0 z-40 bg-header text-header-foreground">
      <div className={cn("flex h-14 items-center gap-3 px-4", !doc && "mx-auto max-w-6xl")}>
        <Link to="/" className="shrink-0" aria-label="Paperclip home">
          <Logo compact={!!doc} />
        </Link>
        {doc && (
          <span
            className="hidden min-w-0 max-w-52 shrink truncate border-l border-header-foreground/30 pl-3 text-sm text-header-foreground/85 lg:block"
            title={doc.name}
          >
            {doc.name}
          </span>
        )}
        <nav
          aria-label="Tools"
          className={cn(
            "flex min-w-0 items-center gap-1 overflow-x-auto text-sm",
            doc ? "mx-auto" : "ml-auto",
          )}
        >
          {links.map((l) => (
            <Link
              key={l.to}
              to={l.to}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-md px-3.5 py-1.5 font-medium text-header-foreground/85 transition-colors hover:bg-header-foreground/15 hover:text-header-foreground",
              )}
              activeProps={{ className: "!bg-background !text-foreground" }}
            >
              <l.icon className="size-4" />
              {l.label}
            </Link>
          ))}
        </nav>
        {loaded &&
          (user ? (
            <div className="flex items-center gap-2 text-sm">
              <span
                className="hidden max-w-36 truncate text-header-foreground/80 sm:inline"
                title={user.email}
              >
                {user.email}
              </span>
              <button
                aria-label="Sign out"
                title="Sign out"
                className="rounded-md p-2 hover:bg-header-foreground/15"
                onClick={() => {
                  void logout().then(() => setUser(null));
                }}
              >
                <LogOut className="size-4" />
              </button>
            </div>
          ) : (
            <Link
              to="/login"
              className="flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold hover:bg-header-foreground/15"
            >
              <UserRound className="size-4" /> Sign in
            </Link>
          ))}
        <DocBar />
      </div>
    </header>
  );
}
