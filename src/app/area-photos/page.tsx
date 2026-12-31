import type { Metadata } from "next";
import { notFound } from "next/navigation";

// PREVIEW ONLY, remove before merging: today's area photos beside free-to-use night shots, in our tone.
export const metadata: Metadata = { title: "Area photos", robots: { index: false } };

const areas = [
  { slug: "soho", name: "Soho", ids: [15510029, 36966860] },
  { slug: "mayfair", name: "Mayfair", ids: [8303994, 34390089] },
  { slug: "shoreditch", name: "Shoreditch", ids: [2697019, 15460730] },
  { slug: "south-bank", name: "South Bank", ids: [30691986, 40758631] },
  { slug: "kings-cross", name: "King's Cross", ids: [4042986, 17160734] },
];

function Tile({ src, label }: { src: string; label: string }) {
  return (
    <div className="relative aspect-[4/3] overflow-hidden rounded-2xl">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" className="photo absolute inset-0 size-full object-cover" />
      <span className="absolute inset-0 bg-gradient-to-t from-black/85 to-black/10" />
      <span className="absolute inset-x-0 bottom-0 p-3 text-sm sm:text-base">{label}</span>
    </div>
  );
}

export default function AreaPhotos() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return (
    <div className="mx-auto max-w-5xl px-4 pt-10 pb-24 sm:px-8">
      <h1 className="text-title font-light">Area photos</h1>
      <p className="mt-2 text-ash">Today&apos;s photo first, then two free-to-use options from Pexels.</p>
      {areas.map((a) => (
        <section key={a.slug} className="mt-8 grid grid-cols-3 gap-2 sm:gap-3">
          <Tile src={`/images/${a.slug}.jpg`} label={`${a.name}, now`} />
          {a.ids.map((id, i) => (
            <Tile key={id} src={`https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=900`} label={`Option ${i + 1}`} />
          ))}
        </section>
      ))}
    </div>
  );
}
