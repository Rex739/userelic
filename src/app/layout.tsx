import type { Metadata } from "next";
import { Geist } from "next/font/google";
import { AppProviders } from "@/providers/app-providers";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist-sans", display: "swap" });

export const metadata: Metadata = {
  title: { default: "userelic", template: "%s | userelic" },
  description: "Invest in real-world assets and access funds when you need them.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" className={geist.variable}><body suppressHydrationWarning><AppProviders>{children}</AppProviders></body></html>;
}
