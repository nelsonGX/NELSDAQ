import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { CreateMarketForm } from "@/components/create-market-form";

export default async function NewMarketPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  return (
    <div className="mx-auto max-w-lg">
      <h1 className="text-2xl font-bold">Create a market</h1>
      <p className="mt-2 text-sm text-zinc-400">
        Anyone can open a perp market. Nothing is minted to you — it just opens a price
        that everyone (including you) can go long or short on with leverage.
      </p>
      <div className="mt-6 rounded-lg border border-white/10 bg-[#0d1117] p-6">
        <CreateMarketForm />
      </div>
    </div>
  );
}
