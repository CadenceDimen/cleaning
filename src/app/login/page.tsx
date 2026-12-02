import { createSupabaseServerClient } from "@/modules/auth/session";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

async function signIn(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const next = String(formData.get("next") ?? "/");

  const supabase = createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    redirect(`/login?error=1&next=${encodeURIComponent(next)}`);
  }

  // Ensure a users row exists (role defaults to customer).
  const [existing] = await db.select().from(users).where(eq(users.authId, data.user.id)).limit(1);
  if (!existing) {
    await db.insert(users).values({
      authId: data.user.id,
      role: "customer",
      email,
      name: email.split("@")[0],
    });
  }

  redirect(next);
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: { error?: string; next?: string };
}) {
  return (
    <div>
      <h1>Log in</h1>
      <p className="subtitle">Customers and cleaners sign in here.</p>
      {searchParams.error && <div className="error">Invalid email or password.</div>}
      <form action={signIn} className="card">
        <input type="hidden" name="next" value={searchParams.next ?? "/"} />
        <p>
          <input name="email" type="email" placeholder="Email" required style={{ width: "100%" }} />
        </p>
        <p>
          <input name="password" type="password" placeholder="Password" required style={{ width: "100%" }} />
        </p>
        <button type="submit">Log in</button>
      </form>
    </div>
  );
}
