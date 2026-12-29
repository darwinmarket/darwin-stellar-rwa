// Constituents + baskets. Each constituent is a testnet mirror of a real (or realistic) asset, priced
// on-chain: crypto via Reflector's CEX/DEX feed, FX + gold via its fiat feed, and everything else from a
// Fixed USD reference (plus the instrument's yield accrual for bills / bonds). Stocks are stand-in
// tokens priced from a live-market snapshot (29 December 2026; RedStone's public gateway is
// closed). The oracle admin can refresh them with oracle.set_feed, or edit them here and redeploy.
export const REFLECTOR = {
  crypto: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63", // testnet: external CEXs & DEXs
  fiat: "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W", // testnet: fiat exchange rates
};

const USD = 100_000_000_000_000n; // $1 at 14 decimals
const px = (usd) => (USD * BigInt(Math.round(usd * 1e6))) / 1_000_000n; // a fixed USD price at 14 decimals

export const CONSTITUENTS = [
  // tokenized cash / T-bill funds
  { sym: "USDY", name: "Ondo US Dollar Yield", issuer: "Ondo Finance", kind: "T-bill note", feed: { fixed: px(1.1) }, apyBps: 450 },
  { sym: "BENJI", name: "Franklin OnChain US Gov Money Fund", issuer: "Franklin Templeton", kind: "Money market fund", feed: { fixed: USD }, apyBps: 410 },
  { sym: "EUTBL", name: "Spiko EU T-Bills Money Market Fund", issuer: "Spiko", kind: "Euro T-bills", feed: { fiat: "EUR" }, apyBps: 200 },
  { sym: "USTRY", name: "Etherfuse US Treasury Stablebond", issuer: "Etherfuse", kind: "US Treasury notes", feed: { fixed: USD }, apyBps: 400 },
  { sym: "GILTS", name: "Etherfuse UK Gilts Stablebond", issuer: "Etherfuse", kind: "UK government bonds", feed: { fiat: "GBP" }, apyBps: 420 },
  { sym: "CETES", name: "Etherfuse Mexican CETES Stablebond", issuer: "Etherfuse", kind: "Mexican T-bills", feed: { fiat: "MXN" }, apyBps: 900 },
  { sym: "TESOURO", name: "Etherfuse Brazil Tesouro Stablebond", issuer: "Etherfuse", kind: "Brazilian T-bills", feed: { fiat: "BRL" }, apyBps: 1400 },
  // hard assets + crypto
  { sym: "GOLD", name: "Tokenized Gold (1 oz)", issuer: "Reflector XAU", kind: "Gold", feed: { fiat: "XAU" }, apyBps: 0 },
  { sym: "BTC", name: "Bitcoin", issuer: "Reflector BTC", kind: "Crypto", feed: { crypto: "BTC" }, apyBps: 0 },
  { sym: "XLM", name: "Stellar Lumens", issuer: "Reflector XLM", kind: "Crypto", feed: { crypto: "XLM" }, apyBps: 0 },
  { sym: "AQUA", name: "Aquarius", issuer: "Aquarius", kind: "Stellar DeFi", feed: { fixed: px(0.002) }, apyBps: 0 },

  // Private credit (securitized private debt / RWA) — invented tokenized bonds, fixed near par + yield
  { sym: "HSME", name: "Helvetia SME Private Debt", issuer: "Helvetia Securitization", kind: "SME private debt", feed: { fixed: px(76.24) }, apyBps: 1200 },
  { sym: "LREN", name: "Lumiere Real Estate Notes", issuer: "Lumiere RE Partners", kind: "Real estate debt", feed: { fixed: px(90.64) }, apyBps: 1000 },
  { sym: "SOLB", name: "Solaris Renewable Energy Bond", issuer: "Solaris Renewables", kind: "Energy project debt", feed: { fixed: px(35.13) }, apyBps: 1150 },
  { sym: "MEMC", name: "Meridian Emerging-Market Credit", issuer: "Meridian Capital", kind: "Emerging-market credit", feed: { fixed: px(89.71) }, apyBps: 1500 },
  { sym: "ATLI", name: "Atlas Infrastructure Debt", issuer: "Atlas Infra", kind: "Infrastructure debt", feed: { fixed: px(26.78) }, apyBps: 1050 },

  // Corporate bonds — invented tokenized corporate bonds with on-chain coupons
  { sym: "APXB", name: "Apex Industries 2029", issuer: "Apex Industries", kind: "Corporate bond", feed: { fixed: px(102.72) }, apyBps: 550 },
  { sym: "NRDB", name: "Nordia Capital Note", issuer: "Nordia Capital", kind: "Corporate bond", feed: { fixed: px(78.57) }, apyBps: 500 },
  { sym: "VRTB", name: "Vertex Telecom 2030", issuer: "Vertex Telecom", kind: "Corporate bond", feed: { fixed: px(48.81) }, apyBps: 650 },
  { sym: "LUMB", name: "Lumen Freight Bond", issuer: "Lumen Freight", kind: "Corporate bond", feed: { fixed: px(77.12) }, apyBps: 470 },
  { sym: "ORNB", name: "Orion Energy 2028", issuer: "Orion Energy", kind: "Corporate bond", feed: { fixed: px(51.12) }, apyBps: 700 },

  // Stocks — stand-in tokenized equities, fixed to a live-market snapshot (keeper-refreshable)
  { sym: "NVDA", name: "NVIDIA", issuer: "Tokenized equity", kind: "US equity", feed: { fixed: px(139.78) }, apyBps: 0 },
  { sym: "AAPL", name: "Apple", issuer: "Tokenized equity", kind: "US equity", feed: { fixed: px(343.35) }, apyBps: 0 },
  { sym: "MSFT", name: "Microsoft", issuer: "Tokenized equity", kind: "US equity", feed: { fixed: px(459.79) }, apyBps: 0 },
  { sym: "GOOGL", name: "Alphabet", issuer: "Tokenized equity", kind: "US equity", feed: { fixed: px(285.59) }, apyBps: 0 },
  { sym: "AMZN", name: "Amazon", issuer: "Tokenized equity", kind: "US equity", feed: { fixed: px(272.73) }, apyBps: 0 },
];

export const BASKETS = [
  {
    symbol: "DXSTK", name: "Big Tech",
    description: "The tech megacaps as tokenized equities: Nvidia, Apple, Microsoft, Alphabet and Amazon.",
    weights: { NVDA: 2800, AAPL: 2100, MSFT: 2100, GOOGL: 1600, AMZN: 1400 },
  },
  {
    symbol: "DXSE", name: "Stellar Ecosystem",
    description: "Stellar-native exposure: XLM at the core, with Aquarius and on-chain US-dollar yield (USDY, BENJI).",
    weights: { XLM: 6000, USDY: 1500, BENJI: 1500, AQUA: 1000 },
  },
  {
    symbol: "DXTB", name: "Global T-Bills",
    description: "Tokenized government cash: Ondo USDY, Franklin BENJI, Spiko euro T-bills and UK gilts.",
    weights: { USDY: 3000, BENJI: 2500, EUTBL: 2500, GILTS: 2000 },
  },
  {
    symbol: "DXPC", name: "Realiz",
    description: "Realize-style securitized private debt: SME loans, real estate, renewable energy and emerging-market credit, tracking real credit markets.",
    weights: { HSME: 2500, LREN: 2000, SOLB: 2000, MEMC: 2000, ATLI: 1500 },
  },
  {
    symbol: "DXCB", name: "Talwex",
    description: "Talwex-style tokenized investment-grade corporate bonds with on-chain USDC coupons.",
    weights: { APXB: 2200, NRDB: 2200, VRTB: 2000, LUMB: 1800, ORNB: 1800 },
  },
  {
    symbol: "DXAW", name: "All-Weather",
    description: "Treasuries, gold, Bitcoin, euro bills and LatAm sovereigns: one token for every regime.",
    weights: { USTRY: 2500, GOLD: 2000, BTC: 2000, EUTBL: 1500, CETES: 1000, TESOURO: 1000 },
  },
];

export const LAUNCH_NAV_USD = 1n; // every basket token launches at $1 (the index, base 100, is the track record)
