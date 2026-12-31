export function GET() {
  return Response.json({
    ok: true,
    runtime: "Vercel Node.js",
    security: "hardened"
  });
}
