import { randomInt } from "node:crypto";
import { once } from "node:events";

/** Bind a Fetch-compatible local port without exposing the fixture externally. */
export async function listenLoopback(server) {
  for (let attempt = 0; attempt < 32; attempt++) {
    const port = randomInt(32000, 42001);
    try {
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
      return port;
    } catch (error) {
      if (error?.code !== "EADDRINUSE" || attempt === 31) throw error;
    }
  }
}
