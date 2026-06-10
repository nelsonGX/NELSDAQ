import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { CreateMarketForm } from "@/components/create-market-form";

export default async function NewMarketPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  return (
    <div className="mx-auto max-w-lg">
      <Link href="/markets" className="text-sm text-muted hover:text-text">
        ← Back to markets
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight">Create a market</h1>
      <p className="mt-2 text-sm text-muted">
        Anyone can open a perp market. Nothing is minted to you — it just opens a
        price that everyone (including you) can go long or short on with leverage.
      </p>
      <div className="card mt-6 p-6">
        <CreateMarketForm />
      </div>
    </div>
  );
}
