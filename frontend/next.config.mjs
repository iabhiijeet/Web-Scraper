import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The API and the dashboard must agree on the API port. Both read the same
// root .env, so changing API_PORT once is enough. API_TARGET can override it.
dotenv.config({ path: path.join(projectRoot, ".env") });

// Never derive this from PORT: in dev, Next sets PORT to its own web port.
const apiPort = process.env.API_PORT || "4000";
const apiTarget = process.env.API_TARGET || `http://127.0.0.1:${apiPort}`;

/** @type {import('next').NextConfig} */
const nextConfig = {
  agentRules: false,
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiTarget}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
