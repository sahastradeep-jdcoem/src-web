import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { ArrowRight } from "lucide-react";
import BrandStrip from "@/components/layout/BrandStrip";
import HeroSection from "@/components/home/HeroSection";
import HomeClubsSection from "@/components/home/HomeClubsSection";
import HomeEventsSection from "@/components/home/HomeEventsSection";
import { Badge } from "@/components/ui/Badge";
import { getHeroOgMetadata } from "@/data/seoMetadata";

export async function generateMetadata(): Promise<Metadata> {
  const heroOg = await getHeroOgMetadata();

  return {
    title: "Sahastradeep - SRC JDCOEM | Student Representative Council • JDCOEM",
    description: "Official digital gateway to the Student Representative Council (SRC) of JD College of Engineering & Management. Explore flagship collegiate fests, 12 student clubs, and campus leadership.",
    alternates: {
      canonical: "https://www.srcjdcoem.in",
    },
    keywords: [
      "SRC JDCOEM",
      "Sahastradeep",
      "Student Representative Council",
      "JDCOEM Nagpur",
      "JD College of Engineering and Management",
      "SRC",
      "Sahastradeep JDCOEM",
    ],
    openGraph: {
      title: heroOg.ogTitle,
      description: heroOg.ogDescription,
      url: "https://www.srcjdcoem.in",
      siteName: "Sahastradeep - SRC JDCOEM",
      images: heroOg.ogImages,
      locale: "en_IN",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: heroOg.ogTitle,
      description: heroOg.ogDescription,
      images: heroOg.twitterImages,
    },
  };
}

export default function HomePage() {
  return (
    <div className="relative bg-[#F8FAFC] text-[#0F172A] min-h-screen font-sans">
      
      {/* 1. CENTERED HERO SECTION WITH PARALLAX BACKDROP & 3D LOGO DISSOLVE */}
      <HeroSection />

      {/* 2. INSTITUTIONAL BRAND STRIP */}
      <BrandStrip />

      {/* 3. FEATURED EVENTS (DYNAMIC FROM ADMIN STUDIO) */}
      <div id="explore">
        <HomeEventsSection />
      </div>

      {/* 4. DYNAMIC CLUBS ECOSYSTEM */}
      <HomeClubsSection />

      {/* 6. PRARAMBH INCEPTION SPOTLIGHT — Sora Bold Section Heading */}
      <section className="py-12 sm:py-20 px-4 sm:px-6 lg:px-8 bg-[#F8FAFC]">
        <div className="max-w-7xl mx-auto">
          <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-12 lg:p-14 flex flex-col lg:flex-row items-center justify-between gap-8 sm:gap-10 shadow-xs">
            
            <div className="space-y-5 max-w-2xl">
              <Badge variant="orange" size="md">
                FOUNDATION MILESTONE
              </Badge>

              <div className="space-y-1.5">
                {/* Heading — Sora Bold */}
                <h2 className="font-section text-3xl sm:text-4xl text-[#17458F] tracking-tight">
                  PRARAMBH
                </h2>
                <p className="text-base font-sans font-semibold text-[#E78023] uppercase tracking-wide">
                  THE BEGINNING OF SAHASTRADEEP
                </p>
              </div>

              <p className="text-sm text-slate-600 leading-relaxed font-sans font-normal">
                The inaugural foundation ceremony that unified all twelve clubs under a single, autonomous student council — badging the first council admins and lighting the perpetual lamp of student leadership.
              </p>

              <div className="pt-2">
                <Link
                  href="/prarambh"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#E78023] hover:bg-[#D26E17] text-white text-xs font-sans font-semibold uppercase tracking-wider shadow-md shadow-[#E78023]/25 transition-all cursor-pointer"
                >
                  <span>Discover Prarambh History</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </div>

            {/* Emblem Image Asset */}
            <div className="flex flex-col items-center">
              <div className="relative h-44 w-44 sm:h-52 sm:w-52 p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-center shadow-inner">
                <Image
                  src="/assets/SRC Logo.png"
                  alt="Sahastradeep Emblem"
                  fill
                  className="object-contain p-3"
                />
              </div>
              <span className="text-xs font-sans font-semibold text-[#17458F] mt-3 uppercase tracking-wider">
                Official Sahastradeep Seal
              </span>
            </div>

          </div>
        </div>
      </section>

    </div>
  );
}
