import type { NextConfig } from "next";

const config: NextConfig = {
  // Keep the document parsers out of the bundle; they are loaded lazily at
  // call time so a cold start never breaks the 401 auth challenge.
  serverExternalPackages: ["pdf-parse", "mammoth", "read-excel-file"],
};

export default config;
