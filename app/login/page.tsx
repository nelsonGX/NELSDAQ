import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";

const MESSAGES: Record<string, string> = {
  not_allowed:
    "That Discord account isn't a member of the group, so it can't access NELSDAQ.",
  invalid_request: "Login session expired or was invalid. Please try again.",
  server_error: "Something went wrong talking to the auth server. Please try again.",
  access_denied: "You declined the login. No problem — try again whenever.",
};

export default async function LoginPage(props: {
  searchParams: Promise<{ error?: string }>;
}) {
  const user = await getCurrentUser();
  if (user) redirect("/");

  const { error } = await props.searchParams;
  const message = error ? MESSAGES[error] ?? "Login failed. Please try again." : null;

  return (
    <div className="mx-auto flex max-w-md flex-col items-center py-20 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-xl bg-brand text-xl font-black text-[var(--brand-ink)]">
        N
      </span>
      <h1 className="mt-5 text-2xl font-bold tracking-tight">Welcome to NELSDAQ</h1>
      <p className="mt-2 text-muted">
        The group&apos;s private leveraged-perps exchange. Log in with Discord to
        start trading.
      </p>

      {message && (
        <p className="mt-6 w-full rounded-xl border border-down/40 bg-down/10 px-4 py-3 text-sm text-down">
          {message}
        </p>
      )}

      <Link
        href="/api/auth/login"
        className="btn btn-primary mt-8 w-full px-6 py-3 text-base"
      >
        Log in with Discord
      </Link>
      <p className="mt-4 text-xs text-faint">Only group members are allowed in.</p>
    </div>
  );
}
