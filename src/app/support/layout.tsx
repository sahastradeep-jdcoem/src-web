import type { Metadata } from "next";
import { DEFAULT_OG_IMAGES, DEFAULT_TWITTER_IMAGES } from "@/data/seoMetadata";

export const metadata: Metadata = {
  title: "SRC Support Desk & Tickets",
  description: "Raise a support ticket or reach the Student Representative Council (SRC) of JDCOEM Nagpur for queries, payment pass issues, club collaborations, or sponsorships.",
  alternates: {
    canonical: "https://www.srcjdcoem.in/support",
  },
  openGraph: {
    title: "SRC Support Desk | SAHASTRADEEP • SRC JDCOEM",
    description: "Raise a support ticket with SRC JDCOEM for pass support, club activities, sponsorships, and official communications.",
    url: "https://www.srcjdcoem.in/support",
    siteName: "Sahastradeep - SRC JDCOEM",
    images: DEFAULT_OG_IMAGES,
  },
  twitter: {
    card: "summary_large_image",
    title: "SRC Support Desk | SAHASTRADEEP • SRC JDCOEM",
    description: "Raise a support ticket with SRC JDCOEM for pass support, club activities, sponsorships, and official communications.",
    images: DEFAULT_TWITTER_IMAGES,
  },
};

export default function ContactLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
