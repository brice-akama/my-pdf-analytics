import Image from "next/image"
import { ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"

// Put your photo in: public/images/hero.jpg
const HERO_IMAGE = "/images/hero.jpg"

export function HeroSection() {
  return (
    <section className="relative w-full overflow-hidden bg-white md:-mt-16 md:flex md:min-h-[704px] md:items-center md:bg-[#0C0D0E]">
      <style>{`@keyframes heroZoom { from { transform: scale(1) } to { transform: scale(1.08) } }`}</style>

      {/* Photo: on its own on phones, full background from tablet up */}
      <div className="relative aspect-[4/3] w-full overflow-hidden md:absolute md:inset-0 md:aspect-auto">
        <Image
          src={HERO_IMAGE}
          alt="Two colleagues reviewing a proposal on a laptop"
          fill
          priority
          sizes="100vw"
          className="object-cover object-[70%_30%] motion-safe:animate-[heroZoom_24s_ease-in-out_infinite_alternate]"
        />
      </div>

      {/* Soft dark shade: tablet and larger only */}
      <div
        aria-hidden="true"
        className="absolute inset-0 hidden bg-[linear-gradient(90deg,rgba(12,13,14,0.96)_0%,rgba(12,13,14,0.94)_22%,rgba(12,13,14,0.86)_38%,rgba(12,13,14,0.55)_55%,rgba(12,13,14,0.18)_76%,rgba(12,13,14,0.12)_100%)] md:block"
      />

      {/* Darkens the top so the white navbar text is easy to read */}
      <div aria-hidden="true" className="absolute inset-x-0 top-0 hidden h-40 bg-gradient-to-b from-black/70 to-transparent md:block" />

      <div className="container relative mx-auto max-w-7xl px-4 py-10 md:py-24">
        <h1 className="max-w-[680px] text-4xl font-extrabold leading-[1.05] tracking-tight text-slate-900 md:text-6xl md:text-white lg:text-7xl">
          Know who’s reading before they reply.
        </h1>

        <p className="mt-6 max-w-lg text-lg leading-relaxed text-slate-600 md:text-xl md:text-slate-200">
          Share proposals securely, see which pages get attention and follow up at the right moment.
        </p>

        {/* Sends the visitor to /signup?email=... */}
       
<form action="/signup" method="get" className="mt-8 flex flex-col gap-3 sm:flex-row">
  <input
    type="email"
    name="email"
    aria-label="Work email address"
    placeholder="Work email address"
    className="h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-base text-slate-900 outline-none focus:ring-2 focus:ring-blue-600 sm:w-[340px] md:border-transparent"
  />
  <Button
    type="submit"
    size="lg"
    className="h-12 rounded-xl bg-blue-600 px-6 text-base font-bold text-white hover:bg-blue-700"
  >
    Start Free Trial
    <ArrowRight className="ml-2 h-5 w-5" />
  </Button>
</form>

<p className="mt-3 text-xs text-slate-500 md:text-slate-300">
  <span className="font-semibold">Track a proposal free</span>
  <span className="mx-1">·</span>
  No credit card required
</p>
      </div>
    </section>
  )
}