import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import "driver.js/dist/driver.css";
import "@/components/tour/tour.css";
import { Suspense } from "react";
import { ThemeProvider } from "@/components/common/ThemeProvider";
import { CampusTimeProvider } from "@/components/common/CampusTimeProvider";
import { LanguageProvider } from "@/components/common/LanguageProvider";
import { NavigationProgressBar } from "@/components/common/NavigationProgressBar";
import { FeedbackProvider } from "@/components/ui/Feedback";
import { RingingScreen } from "@/components/common/RingingScreen";
import { TourProvider } from "@/components/tour/TourProvider";
import { ErrorReporter } from "@/components/common/ErrorReporter";
import { TermsGate } from "@/components/common/TermsGate";
import { IntroVideoGate } from "@/components/guide/IntroVideoGate";

const inter = Inter({ subsets: ["latin"] });

export const viewport: Viewport = {
  themeColor: "#000000",
  width: "device-width",
  initialScale: 1,
  // Pinch-zoom stays enabled (accessibility); content may draw under notches, padded with safe-area insets.
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: "CampusFleet | Smart Campus Transport & Fleet Management System",
  description:
    "Enterprise campus fleet management system featuring reserved seat bookings, automated standby queue management, live GPS telematics, and cryptographic digital QR pass validation.",
  manifest: "/manifest.webmanifest",
  applicationName: "CampusFleet",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "CampusFleet",
  },
  other: {
    "mobile-web-app-capable": "yes",
  },
  // Small-size weight of the mark for browser tabs; full icon for home screens (tools/gen-brand.mjs).
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
    ],
    shortcut: "/favicon-32.png",
    apple: "/apple-touch-icon.png",
  },
};


export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("campusfleet_theme")||localStorage.getItem("campusride_theme")||localStorage.getItem("bussync_theme");var isDark=t==="dark"||(!t&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;if(isDark){r.classList.add("dark");r.style.colorScheme="dark";}else{r.classList.remove("dark");r.style.colorScheme="light";}var m=document.querySelector('meta[name="theme-color"]');if(m){m.setAttribute("content",isDark?"#000000":"#ffffff");}window.addEventListener("error",function(e){var s=(e&&e.message)||"";if(s.indexOf("Loading chunk")!==-1||s.indexOf("ChunkLoadError")!==-1||s.indexOf("Failed to fetch dynamically imported module")!==-1){window.location.reload();}});window.addEventListener("unhandledrejection",function(e){var s=(e&&e.reason&&e.reason.message)||String((e&&e.reason)||"");if(s.indexOf("Loading chunk")!==-1||s.indexOf("ChunkLoadError")!==-1||s.indexOf("Failed to fetch dynamically imported module")!==-1){window.location.reload();}});}catch(e){}})();`,
          }}
        />
      </head>
      <body className={inter.className}>
        <ThemeProvider>
          <FeedbackProvider>
            <TourProvider>
              <ErrorReporter />
          <LanguageProvider>
            <CampusTimeProvider>
              <Suspense fallback={null}>
                <NavigationProgressBar />
              </Suspense>
              {children}
              <RingingScreen />
              <TermsGate />
              <IntroVideoGate />
            </CampusTimeProvider>
          </LanguageProvider>
            </TourProvider>
          </FeedbackProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
