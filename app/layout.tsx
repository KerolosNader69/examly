import type { Metadata } from "next";
import { Poppins, Inter, Noto_Sans_Arabic } from "next/font/google";
import "./globals.css";
import ThemeProvider from "@/components/ThemeProvider";
import { ToastProvider } from "@/components/ui/Toast";

const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["600", "700"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500"],
});

// Arabic text (lang="ar" blocks, e.g. on the pricing page). Self-hosted by next/font; not
// preloaded, so pages without Arabic text never download it.
const notoArabic = Noto_Sans_Arabic({
  variable: "--font-arabic",
  subsets: ["arabic"],
  weight: ["400", "600", "700"],
  preload: false,
});

const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "https://examly.site";

export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  title: {
    default: "Examly — AI-Powered Oral Exams for Teachers & Students",
    template: "%s | Examly",
  },
  description:
    "Transform oral assessment with Examly. Create AI-graded speaking exams, automate evaluation, prevent tab switching, and save grading hours for educators.",
  keywords: [
    "Examly",
    "AI oral exams",
    "AI grading for teachers",
    "automated oral assessment",
    "EdTech AI platform",
    "voice exam AI",
    "speaking exam evaluation",
  ],
  authors: [{ name: "Examly Team" }],
  creator: "Examly",
  publisher: "Examly",
  alternates: {
    canonical: "/",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: baseUrl,
    siteName: "Examly",
    title: "Examly — AI-Powered Oral Exams for Teachers & Students",
    description:
      "Transform oral assessment with Examly. Create AI-graded speaking exams, automate evaluation, prevent tab switching, and save grading hours for educators.",
    images: [
      {
        url: `${baseUrl}/og-image.png`,
        width: 1200,
        height: 630,
        alt: "Examly — AI-Powered Oral Examinations",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Examly — AI-Powered Oral Exams for Teachers & Students",
    description:
      "Transform oral assessment with Examly. Create AI-graded speaking exams, automate evaluation, prevent tab switching, and save grading hours for educators.",
    images: [`${baseUrl}/og-image.png`],
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.png", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
    apple: "/icon.png",
  },
  verification: {
    google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION || "3Ur0hbxLdeFIL3pLwLZhAQ2levZpN-qx548Od2-VA50",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${poppins.variable} ${inter.variable} ${notoArabic.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col font-inter bg-bg-light text-text-dark dark:bg-deep-teal dark:text-light-mint">
        <ThemeProvider>
          <ToastProvider>{children}</ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
