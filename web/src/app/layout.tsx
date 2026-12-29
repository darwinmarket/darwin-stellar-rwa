import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "../components/Providers";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

// metadataBase is the PUBLIC domain (app.darwin.market), NOT the Vercel origin — the app is served
// under /stellar via a rewrite, so a relative og:image must resolve on the public host or the preview
// shows nowhere.
const SITE = "https://app.darwin.market";
const PATH = "/stellar";
const DESCRIPTION =
  "Darwin turns a whole investment strategy into one token on Stellar: one trade buys a diversified basket of tokenized real-world assets (treasuries, private credit, corporate bonds, gold, crypto, equities), and a zero-knowledge layer keeps your positions private while the vault stays fully verifiable on-chain. Priced on-chain by Reflector.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: "Darwin | Confidential real-world-asset baskets on Stellar", template: "Darwin | %s" },
  description: DESCRIPTION,
  keywords: [
    "Darwin", "Stellar", "Soroban", "real-world assets", "RWA", "tokenized assets", "basket", "index",
    "zero-knowledge", "ZK", "UltraHonk", "Noir", "confidential", "privacy", "DeFi", "USDC", "Reflector",
    "treasuries", "stablebonds", "tokenized stocks", "private credit",
  ],
  alternates: { canonical: PATH },
  openGraph: {
    type: "website",
    url: `${SITE}${PATH}`,
    siteName: "Darwin",
    title: "Darwin — one token, a whole strategy, with zero-knowledge privacy",
    description: DESCRIPTION,
    images: [{ url: `${PATH}/og.png`, width: 1200, height: 630, alt: "Darwin on Stellar" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Darwin — confidential RWA baskets on Stellar",
    description: DESCRIPTION,
    images: [`${PATH}/og.png`],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable}`}>
      <head>
        <link rel="preconnect" href="https://soroban-testnet.stellar.org" crossOrigin="anonymous" />
      </head>
      {/* Browser extensions inject attributes onto <body> before hydration — benign mismatch. */}
      <body suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
