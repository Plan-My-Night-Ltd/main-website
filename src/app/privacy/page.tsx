import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { contactEmail } from "@/lib/contact";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "What Plan My Nights collects about you, why, who we share it with, and your rights.",
};

// TODO before the beta (1 Jan): fill in who runs Plan My Nights. The contact email comes
// from NEXT_PUBLIC_CONTACT_EMAIL (src/lib/contact.ts).
// Google and Apple sign-in both ask for this page's address.
const operator = "[Company legal name], [registered address]";
const lastUpdated = "15 December 2026";

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 pt-16 pb-8 sm:px-8 sm:pt-24">
      <h1 className="text-title font-light">Privacy policy</h1>
      <p className="mt-4 text-ash">Last updated {lastUpdated}</p>

      <Section title="Who we are">
        <p>
          Plan My Nights plans evenings out in London. It is run by {operator}, which is responsible for your personal
          data (the &ldquo;controller&rdquo;). For anything about your data, email {contactEmail}.
        </p>
      </Section>

      <Section title="What we collect">
        <List>
          <li>
            <strong>Your account.</strong> Your name, email address and password. Passwords are stored encrypted, and we
            can&apos;t see them. If you sign in with Google, we receive your name, email address and profile photo from
            Google. If you sign in with Apple, we receive your name and email address, or an Apple relay address if you
            chose to hide your email.
          </li>
          <li>
            <strong>Your agreement.</strong> When you create an account, that you confirmed you&apos;re 18 or over and
            accepted this policy, and when.
          </li>
          <li>
            <strong>The nights you plan.</strong> Your answers (date, start time, who you&apos;re going with, party size,
            area, budget, the feel and music you&apos;re after), the plan we made, any venues you swapped, and when you
            planned it.
          </li>
          <li>
            <strong>Places you&apos;ve been and liked.</strong> Venues you mark as visited or as booked, venues you
            save as favourites, and nights you confirm.
          </li>
          <li>
            <strong>Messages to our AI.</strong> What you type into the plan chat to change your night. We send it to
            our AI provider to answer you (see below) but don&apos;t store it ourselves. Your browser keeps the
            conversation until you close the tab.
          </li>
          <li>
            <strong>How you use your plan.</strong> When you tap through from Plan My Nights to a venue&apos;s booking
            page, website, Instagram or a map, we note which venue, which link and when. We also count things like
            sharing a plan, adding it to your calendar and opening the chat. If you&apos;re signed in, this is linked to
            your account.
          </li>
          <li>
            <strong>Booking requests.</strong> If you ask us to book, your name, email, phone number, party size, date
            and any notes.
          </li>
          <li>
            <strong>Technical data.</strong> Cookies that keep you signed in, and the IP address and browser details
            our hosting provider logs to keep the site secure.
          </li>
        </List>
      </Section>

      <Section title="How we use it, and why we're allowed to">
        <List>
          <li>
            <strong>To run your account and show and save your plans.</strong> This is needed to provide the service
            you signed up for (contract).
          </li>
          <li>
            <strong>To arrange bookings you ask for.</strong> This can mean passing your name, party size and date to
            the venue (contract).
          </li>
          <li>
            <strong>To pick the venues for your night.</strong> Claude, an AI model made by Anthropic, chooses venues
            from our list to match your answers and replies to your chat messages. It gets your answers, the venues
            you&apos;ve been to and your messages, but never your name or email address. Its picks are suggestions you
            can change. No decision with legal or similarly significant effects is made about you automatically
            (contract).
          </li>
          <li>
            <strong>To improve Plan My Nights.</strong> For example, seeing which areas and budgets people choose, which
            venues and booking sites they go on to, and how often they come back, so our recommendations get better. We have a legitimate interest in understanding
            how the service is used.
          </li>
          <li>
            <strong>To keep the site secure and meet our legal duties</strong> (legitimate interests and legal
            obligation).
          </li>
        </List>
        <p className="mt-4">
          We don&apos;t sell your data, and we don&apos;t use it for advertising. We only email you about your account
          and bookings you&apos;ve asked us to make. We don&apos;t send marketing emails.
        </p>
      </Section>

      <Section title="Who we share it with">
        <p>Only the companies that help us run Plan My Nights, each under a contract that protects your data:</p>
        <List>
          <li>Supabase, which stores our database and runs sign-in.</li>
          <li>
            Anthropic, which provides the AI that picks venues and answers the plan chat. It doesn&apos;t use your
            data to train its models.
          </li>
          <li>Vercel, which hosts the website.</li>
          <li>Resend, which sends account and booking emails.</li>
          <li>Google or Apple, only if you choose to sign in with them.</li>
          <li>The venue, for a booking you ask us to make.</li>
        </List>
        <p className="mt-4">
          If you share a plan, anyone with the link can see that night: the venues, date, time and party size. They
          don&apos;t see your email address or your other nights.
        </p>
        <p className="mt-4">
          Some of these companies store data outside the UK, including in the United States. When that happens, the
          safeguards UK law requires are in place, such as the UK&ndash;US data bridge or the UK International Data
          Transfer Agreement.
        </p>
      </Section>

      <Section title="Cookies">
        <p>
          We only use cookies that keep you signed in. They are essential for your account to work, so we don&apos;t
          ask for permission. We don&apos;t use advertising or tracking cookies. If that changes, we&apos;ll update this
          page and ask first.
        </p>
        <p className="mt-4">
          Your browser also keeps a few things for the site to work: the plan you last opened, whether there&apos;s a
          new night to look at, and the plan chat until you close the tab. These stay on your device.
        </p>
      </Section>

      <Section title="How long we keep it">
        <List>
          <li>Your account, plans, places, favourites and AI picks: until you delete your account.</li>
          <li>Booking requests: for two years after the night, or until you delete your account, then deleted.</li>
          <li>
            Counts of links tapped and plan features used: kept to see how Plan My Nights is used, but no longer linked to
            you once your account is deleted.
          </li>
          <li>Hosting security logs: for the short period our hosting provider keeps them.</li>
        </List>
        <p className="mt-4">
          You can delete your account at any time from your account page: open{" "}
          <Link href="/account" className="underline underline-offset-4">
            Your nights
          </Link>{" "}
          and choose &ldquo;Delete your account&rdquo; at the bottom. It happens straight away. Copies in our database
          backups are overwritten within 30 days. You can also ask us to do it at {contactEmail}.
        </p>
      </Section>

      <Section title="Your rights">
        <p>
          Under UK data protection law you can ask to see the data we hold about you, correct it, delete it, receive a
          copy to take elsewhere, or object to or limit how we use it. You can delete your account yourself (see
          above). For anything else, email {contactEmail}, and we&apos;ll reply within one month.
        </p>
        <p className="mt-4">
          If you&apos;re unhappy with how we&apos;ve handled your data, you can complain to the Information
          Commissioner&apos;s Office at{" "}
          <a href="https://ico.org.uk/make-a-complaint/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
            ico.org.uk
          </a>{" "}
          or on 0303 123 1113. We&apos;d appreciate the chance to put it right first.
        </p>
      </Section>

      <Section title="Age">
        <p>Plan My Nights is for people aged 18 and over. We don&apos;t knowingly collect data from anyone younger.</p>
      </Section>

      <Section title="Changes">
        <p>
          If we change this policy, we&apos;ll update the date at the top. If a change affects how we use data you&apos;ve
          already given us, we&apos;ll tell you by email first.
        </p>
      </Section>

      <p className="mt-16 text-sm text-ash">
        <Link href="/" className="hover:text-white">
          Back to Plan My Nights
        </Link>
      </p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-12 border-t border-line pt-8 leading-relaxed text-white/85">
      <h2 className="mb-4 font-display text-2xl font-light text-white">{title}</h2>
      {children}
    </section>
  );
}

function List({ children }: { children: ReactNode }) {
  return <ul className="mt-4 list-disc space-y-3 pl-5 marker:text-ash [&_strong]:font-normal [&_strong]:text-white">{children}</ul>;
}
