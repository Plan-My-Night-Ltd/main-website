import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Areas we've stopped listing (under 50 venues). Temporary, in case they come back.
  async redirects() {
    return [
      { source: "/areas/:slug(wapping|hampstead)", destination: "/areas", permanent: false },
      { source: "/areas/carnaby", destination: "/areas/soho", permanent: false }, // part of Soho now
    ];
  },
};

export default nextConfig;
