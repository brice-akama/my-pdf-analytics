import Image from "next/image"

// To show an official logo instead of the name, save the file in
// public/images/integrations/ and set "logo", for example:
// logo: "/images/integrations/slack.svg"
const TOOLS: { name: string; color: string; logo?: string }[] = [
  { name: "Slack", color: "#4A154B" },
  { name: "HubSpot", color: "#FF7A59" },
  { name: "Microsoft Teams", color: "#6264A7" },
]

export function IntegrationsSection() {
  return (
    <section className="w-full bg-white py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 text-center">
        <h2 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          DocMetrics works where you work
        </h2>
        <p className="mt-4 text-lg text-slate-600">
          Connect DocMetrics with the tools your team already uses.
        </p>

        <div className="mt-10 flex flex-col items-center justify-center gap-5 sm:flex-row">
          {TOOLS.map((tool) => (
            <div
              key={tool.name}
              className="flex h-24 w-full max-w-xs items-center justify-center rounded-2xl border border-slate-200 bg-white px-4 shadow-sm"
            >
              {tool.logo ? (
                <Image src={tool.logo} alt={tool.name} width={160} height={48} className="h-12 w-40 object-contain" />
              ) : (
                <span className="text-2xl font-extrabold" style={{ color: tool.color }}>
                  {tool.name}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}