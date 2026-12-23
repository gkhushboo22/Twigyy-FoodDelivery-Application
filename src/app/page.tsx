import Link from "next/link";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6 py-12">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Twiggy Genie</h1>
        <p className="mt-2 text-sm text-neutral-600">
          Manage your account, dietary preferences, and delivery address.
        </p>
      </div>
      <nav className="flex flex-wrap gap-3">
        <Link
          href="/signup"
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
        >
          Sign up
        </Link>
        <Link
          href="/login"
          className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-900 hover:bg-neutral-100"
        >
          Log in
        </Link>
        <Link
          href="/profile"
          className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-900 hover:bg-neutral-100"
        >
          Profile
        </Link>
      </nav>
    </main>
  );
}
