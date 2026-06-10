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
    <div className="mx-auto max-w-md py-16 text-center">
      <h1 className="text-3xl font-bold text-emerald-400">NELSDAQ</h1>
      <p className="mt-3 text-zinc-400">
        The group&apos;s private stock exchange. Log in with Discord to start trading.
      </p>
      {message && (
        <p className="mt-6 rounded border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          {message}
        </p>
      )}
      <Link
        href="/api/auth/login"
        className="mt-8 inline-block rounded bg-indigo-600 px-6 py-3 font-semibold text-white hover:bg-indigo-500"
      >
        Log in with Discord
      </Link>
      <p className="mt-4 text-xs text-zinc-600">Only group members are allowed in.</p>
    </div>
  );
}
