import Link from "next/link";
import { AccountMenu, ControlCenterLink } from "@/components/account-menu";
import { Wordmark } from "@/components/logo";

export function SiteHeader() {
  return (
    <header className="relative z-20 bg-black has-[[data-account-sheet]]:z-50">
      <div className="mx-auto grid max-w-7xl grid-cols-[1fr_auto_1fr] items-center gap-4 px-4 py-4 sm:px-8">
        <nav className="text-sm">
          <Link href="/areas" className="text-white/75 underline-offset-8 hover:text-white hover:underline">
            Areas
          </Link>
        </nav>
        <Link href="/" className="-my-3 py-3">
          <Wordmark className="w-36 min-[360px]:w-42 sm:w-52" />
        </Link>
        <nav className="flex items-center justify-end gap-6 text-sm">
          <Link
            href="/plan"
            className="hidden text-white/75 underline-offset-8 hover:text-white hover:underline md:inline"
          >
            Plan my night
          </Link>
          <ControlCenterLink />
          <AccountMenu />
        </nav>
      </div>
    </header>
  );
}
