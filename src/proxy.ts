import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  // The page renderer has no Server Actions or form POST handlers.
  if (request.method === "POST") {
    return new NextResponse(null, {
      status: 405,
      headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" },
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api(?:/|$)|_next(?:/|$)|images(?:/|$)|healthz$|robots\\.txt$|sitemap\\.xml$|llms\\.txt$).*)"],
};
