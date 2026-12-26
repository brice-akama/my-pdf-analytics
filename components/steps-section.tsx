import Image from "next/image"
 

// To use your own illustration, save it in public/images/ and set
// "illustration", for example: illustration: "/images/step-1.svg"
const STEPS: {
  title: string
  text: string
  color: string
  illustration: string
}[] = [
  {
    title: "Upload",
    text: "Add your proposal or deck.",
    color: "#B8CBEA",
    illustration: "/assets/illustrations/step-upload.png",
  },
  {
    title: "Protect",
    text: "Choose who can open it and for how long.",
    color: "#CFB5F5",
    illustration: "/assets/illustrations/step-share.png",
  },
  {
    title: "Track",
    text: "See visits and time on each page.",
    color: "#FFB3A8",
    illustration: "/assets/illustrations/step-track.png",
  },
  {
    title: "Follow up",
    text: "Use engagement insights to follow up with better context.",
    color: "#FFD55C",
    illustration: "/assets/illustrations/consultant-hero.png",
  },
]

export function StepsSection() {
  return (
    <section className="w-full bg-white py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4">
        <h2 className="mb-10 text-center text-3xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          From upload to follow-up in four steps
        </h2>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(({ title, text, color,   illustration }, i) => (
            <article key={title} className="flex flex-col rounded-2xl p-6" style={{ backgroundColor: color }}>
              <p className="text-slate-900">Step {i + 1}</p>
              <h3 className="mt-3 text-xl font-bold text-slate-900">{title}</h3>
              <p className="mt-2 text-slate-800">{text}</p>

              {/* Illustration area: same size in every card */}
              {/* Illustration area */}
<div className="relative mt-auto flex h-48 items-end justify-center pt-6">
  <Image
    src={illustration}
    alt={`${title} illustration`}
    fill
    sizes="(max-width: 640px) 100vw, 25vw"
    className="object-contain object-bottom pt-6"
  />
</div>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}