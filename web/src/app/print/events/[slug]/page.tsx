import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EventArtworks, EventBody, EventHero, ProjectReportSection, getEvent } from "@/features/events";
import { getSiteSettings } from "@/sanity/lib/settings";

/**
 * Print layout of one event, used only by the report generator (features/reports) to make the PDF.
 * It shows the same content as the event page, without the site header, footer or related events.
 * Not for search engines. It renders published content only, like the public page.
 */

type Props = { params: Promise<{ slug: string }> };

// Hides the site chrome (everything outside <main>) and sets the A4 page for the printed PDF.
const PRINT_CSS = `
@page { size: A4; margin: 16mm 14mm; }
.report-print { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
@media print {
  body > :not(main) { display: none !important; }
  .report-print section, .report-print figure, .report-print li, .report-print blockquote { break-inside: avoid; }
  .report-print h1, .report-print h2, .report-print h3 { break-after: avoid; }
}
`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const event = await getEvent((await params).slug);
  return {
    title: event ? `Report: ${event.title}` : undefined,
    robots: { index: false, follow: false },
  };
}

export default async function EventPrintPage({ params }: Props) {
  const slug = (await params).slug;
  const [event, settings] = await Promise.all([getEvent(slug), getSiteSettings()]);
  if (!event) notFound();

  return (
    <div className="report-print">
      <style dangerouslySetInnerHTML={{ __html: PRINT_CSS }} />
      <EventHero event={event} />
      <EventBody event={event} labels={settings.labels} showActions={false} />
      <ProjectReportSection report={event.report} labels={settings.labels} />
      <EventArtworks artworks={event.artworks ?? []} heading={settings.labels.eventArtworksHeading} labels={settings.labels} />
    </div>
  );
}
