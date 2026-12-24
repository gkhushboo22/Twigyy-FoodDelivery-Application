import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SESSION_COOKIE_NAME, verifySessionJwt } from "@/domain/auth";

export default async function HomePage() {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const userId = sessionToken ? await verifySessionJwt(sessionToken) : null;

  if (userId) {
    redirect("/chat");
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6 py-12">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Twiggy Genie</h1>
        <p className="mt-2 text-sm text-neutral-600">
          Log in or create an account to order food with Genie. Every suggestion
          and order is personalized to your city, diet, allergens, and budget.
        </p>
      </div>
      <nav className="flex flex-wrap gap-3">
        <Link
          href="/login"
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
        >
          Log in
        </Link>
        <Link
          href="/signup"
          className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-900 hover:bg-neutral-100"
        >
          Sign up
        </Link>
      </nav>
    </main>
  );
}
