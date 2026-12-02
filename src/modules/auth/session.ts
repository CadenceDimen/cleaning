import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";

/**
 * Dev-only session fallback. Active ONLY when Supabase is not configured AND
 * ALLOW_DEV_LOGIN=1 is set explicitly — used by local E2E runs where no real
 * Supabase project exists. Never active in production (Supabase keys set).
 */
export function devLoginEnabled(): boolean {
  return (
    process.env.ALLOW_DEV_LOGIN === "1" &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder"))
  );
}

export const DEV_SESSION_COOKIE = "dev_session_email";

export function createSupabaseServerClient() {
  const cookieStore = cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (toSet: { name: string; value: string; options: Record<string, unknown> }[]) => {
          try {
            toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // Server Component — refresh handled by middleware
          }
        },
      },
    },
  );
}

export type SessionUser = {
  authId: string;
  email: string;
  role: "customer" | "cleaner" | "admin";
  userId: string;
  name: string;
};

/** Resolve the signed-in user's role from Supabase auth + the users table. */
export async function getSessionUser(): Promise<SessionUser | null> {
  if (devLoginEnabled()) {
    const cookieStore = await cookies();
    const email = cookieStore.get(DEV_SESSION_COOKIE)?.value;
    if (email) {
      const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
      if (row) {
        return {
          authId: row.authId,
          email: row.email,
          role: row.role as SessionUser["role"],
          userId: row.id,
          name: row.name,
        };
      }
    }
  }

  const supabase = createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const [row] = await db
    .select()
    .from(users)
    .where(eq(users.authId, user.id))
    .limit(1);
  if (!row) return null;

  return {
    authId: user.id,
    email: row.email,
    role: row.role as SessionUser["role"],
    userId: row.id,
    name: row.name,
  };
}

/**
 * Role gate — the single place route guards live. Customer can't reach the
 * cleaner dashboard, cleaner can't reach admin, anonymous gets bounced to login.
 */
export async function requireRole(
  allowed: Array<SessionUser["role"]>,
): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new AuthError("UNAUTHENTICATED");
  if (!allowed.includes(user.role)) throw new AuthError("FORBIDDEN");
  return user;
}

export class AuthError extends Error {
  constructor(public code: "UNAUTHENTICATED" | "FORBIDDEN") {
    super(code);
  }
}
