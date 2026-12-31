import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { wordmark } from "@/components/logo";
import { getArea } from "@/lib/venues";
import { longDate } from "@/lib/format";
import { decodeAnswers } from "@/lib/plan/answers";
import { nightShape, whereLabel } from "@/lib/plan/describe";

// The link preview when a plan is shared (spec 9): the date, the area and the shape of
// the night over the neighbourhood's photo. No venue names: this image can't see the
// share link's signature, so it shows only what anyone with the address could work out.

export const alt = "A night out planned on Plan My Nights";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const answers = decodeAnswers(id);
  const slug = answers && getArea(answers.area) ? answers.area : "hero-street";
  const photo = await readFile(join(process.cwd(), "public/images", `${slug}.jpg`))
    .then((b) => `data:image/jpeg;base64,${b.toString("base64")}`)
    .catch(() => null);

  const title = answers ? longDate(answers.date) : "Your night out";
  const line = answers
    ? [whereLabel(answers.area), nightShape(answers), `${answers.partySize} ${answers.partySize === 1 ? "person" : "people"}`].join("  ·  ")
    : "Dinner, drinks and dancing in London, planned in a minute";

  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", background: "#040714", color: "#f4ecdd" }}>
      {photo && (
        <img src={photo} alt="" width={1200} height={630} style={{ position: "absolute", top: 0, left: 0, width: 1200, height: 630, objectFit: "cover", opacity: 0.6, filter: "grayscale(1)" }} />
      )}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: 1200,
          height: 630,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          background: "linear-gradient(0deg, rgba(4,7,20,0.92) 0%, rgba(4,7,20,0.35) 60%, rgba(4,7,20,0.6) 100%)",
        }}
      >
        <svg width={400} height={400 / wordmark.ratio} viewBox={wordmark.viewBox} fill="#f4ecdd">
          <path d={wordmark.letters} />
          <path fillRule="evenodd" d={wordmark.glass} />
        </svg>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 26, letterSpacing: 8, color: "#a5a8b5" }}>OUR NIGHT OUT</div>
          <div style={{ fontSize: 84, fontWeight: 300, marginTop: 14, lineHeight: 1.05 }}>{title}</div>
          <div style={{ fontSize: 34, marginTop: 22, color: "#ddd8d0" }}>{line}</div>
        </div>
      </div>
    </div>,
    size,
  );
}
