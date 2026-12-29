"use client";

import { memo, useState, type CSSProperties } from "react";
import { withBase } from "@/lib/basePath";

/** Logos served locally so nothing depends on a third-party CDN: coin logos, and for the
 *  Stellar RWAs the issuing sovereign's flag (bonds / bills) or the fund's mark. */
const COIN_ICONS = new Set(["BTC", "ETH"]);
const RWA_ICONS = new Set([
  "XLM", "GOLD", "USDY", "BENJI", "EUTBL", "USTRY", "GILTS", "CETES", "TESOURO",
  // invented bonds — gradient sector-glyph SVG logos
  "HSME", "LREN", "SOLB", "MEMC", "ATLI", "APXB", "NRDB", "VRTB", "LUMB", "ORNB",
]);
// Real brand logos served as PNG: RWA funds (Ondo USDY, Franklin BENJI), Stellar DeFi (Aquarius), stocks.
const PNG_LOGOS = new Set(["USDY", "BENJI", "AQUA", "NVDA", "AAPL", "MSFT", "GOOGL", "AMZN"]);

const logoUrl = (symbol: string) =>
  PNG_LOGOS.has(symbol)
    ? withBase(`/logos/rwa/${symbol}.png`)
    : COIN_ICONS.has(symbol)
      ? withBase(`/logos/crypto/${symbol}.png`)
      : RWA_ICONS.has(symbol)
        ? withBase(`/logos/rwa/${symbol}.svg`)
        : "";

export const StockLogo = memo(function StockLogo({ sym, size = 22 }: { sym: string; size?: number }) {
  const symbol = sym.trim().toUpperCase();
  const src = logoUrl(symbol);
  const [failed, setFailed] = useState<string | null>(null);
  const style = { width: size, height: size, borderRadius: 999 };

  if (src && failed !== src) {
    return (
      // Loaded eagerly: these sit above the fold (hero chips, tile headers) and weigh a few kB
      // each, so deferring them only made them pop in after everything else had settled.
      // eslint-disable-next-line @next/next/no-img-element -- external logo CDN, fixed tiny sizes
      <img className="slogo" src={src} alt="" width={size} height={size} onError={() => setFailed(src)} style={style} />
    );
  }
  return (
    <span aria-hidden className="slogo slogo-fb" style={{ ...style, fontSize: Math.round(0.4 * size), letterSpacing: "-0.02em" }}>
      {symbol.slice(0, 2)}
    </span>
  );
});

// Baskets that represent a real platform/brand show that brand's logo instead of a constituent stack.
const BASKET_LOGOS: Record<string, string> = { DXPC: "REALIZE", DXCB: "TALWEX" };

/** Does this basket have its own brand logo (Realize/Talwex)? */
export const hasBasketLogo = (symbol: string) => !!BASKET_LOGOS[(symbol ?? "").toUpperCase()];

/** A basket's icon: its brand logo (Realize/Talwex) when it has one, else the constituent LogoStack. */
export const BasketIcon = memo(function BasketIcon({
  symbol,
  legs,
  size = 28,
  max = 4,
}: {
  symbol: string;
  legs: { symbol: string }[];
  size?: number;
  max?: number;
}) {
  const brand = BASKET_LOGOS[(symbol ?? "").toUpperCase()];
  const [failed, setFailed] = useState(false);
  if (brand && !failed) {
    // eslint-disable-next-line @next/next/no-img-element -- local brand logo, fixed tiny size
    return (
      <img
        className="slogo"
        src={withBase(`/logos/rwa/${brand}.png`)}
        alt=""
        width={size}
        height={size}
        onError={() => setFailed(true)}
        style={{ width: size, height: size, objectFit: "contain" }}
      />
    );
  }
  return <LogoStack legs={legs} size={size} max={max} />;
});

export const LogoStack = memo(function LogoStack({
  legs,
  size = 28,
  max = 4,
}: {
  legs: { symbol: string }[];
  size?: number;
  max?: number;
}) {
  const overlap = Math.round(0.29 * size);
  return (
    <span className="stack" style={{ "--overlap": `${overlap}px` } as CSSProperties} aria-hidden>
      {legs.slice(0, max).map((leg, i) => (
        <StockLogo key={`${leg.symbol}-${i}`} sym={leg.symbol} size={size} />
      ))}
    </span>
  );
});
