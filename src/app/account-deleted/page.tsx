import type { Metadata } from "next";
import Link from "next/link";
import { button } from "@/components/ui";

export const metadata: Metadata = {
  title: "Account deleted",
  robots: { index: false },
};

// Where deleting an account lands (src/app/account/actions.ts). Signed out by then.
export default function AccountDeletedPage() {
  return (
    <div className="mx-auto max-w-md px-4 pt-16 pb-8 sm:pt-24">
      <h1 className="text-title font-light">Your account is deleted.</h1>
      <p className="mt-3 text-ash">
        We&apos;ve removed your account, your saved nights and the places you&apos;ve been. Thanks for trying
        Plan My Nights.
      </p>
      <Link href="/" className={`${button.light} mt-10`}>
        Back to Plan My Nights
      </Link>
    </div>
  );
}
