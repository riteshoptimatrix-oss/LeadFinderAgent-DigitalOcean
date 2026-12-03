import type { Metadata } from "next";
import "./globals.css";
import Providers from "@/src/components/Providers";
import { Toaster } from "sonner";
import PageLoader from "@/src/components/PageLoader";
import PageBackground from "@/src/components/PageBackground";

export const metadata: Metadata = {
  title: "LeadFinderAgent",
  description: "Production-ready Lead Finder Agent",
  icons: {
    icon: [
      { url: "/logo_mark.png", type: "image/png" },
      { url: "/favicon.ico" },
    ],
    shortcut: "/logo_mark.png",
    apple: "/logo_mark.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased relative">
        <PageBackground />
        <PageLoader />
        <Providers>
          <div className="relative z-10">
            {children}
          </div>
          <Toaster position="top-right" richColors />
        </Providers>
      </body>
    </html>
  );
}
