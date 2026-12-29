// Served under app.darwin.market/stellar (rewritten from the main Darwin app), so every page,
// asset and API route lives below the base path. Empty for a standalone deploy.
const basePath = process.env.DARWIN_BASE_PATH ?? "/stellar";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  basePath,
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
  // bb.js / noir_js are heavy native/WASM packages — keep them external to the server bundle so their
  // WASM loads at runtime (the /api/confidential prover route runs on the Node runtime).
  serverExternalPackages: ["@aztec/bb.js", "@noir-lang/noir_js", "@noir-lang/noirc_abi", "@noir-lang/acvm_js"],
};

export default nextConfig;
