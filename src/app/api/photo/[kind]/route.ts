// Placeholder proof photos for the demo (real app: Supabase Storage signed URLs).
const LABEL: Record<string, string> = { picked_up: "صورة الاستلام من المتجر", delivered: "صورة التسليم" };
export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const o = new URL(req.url).searchParams.get("o")?.replace(/[^A-Za-z0-9-]/g, "") ?? "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#e3f4ef"/><rect x="110" y="55" width="100" height="80" rx="8" fill="#0e7c66"/><path d="M110 85h100" stroke="#fff" stroke-width="4"/><text x="160" y="165" font-family="sans-serif" font-size="16" text-anchor="middle" fill="#0a5c4b">${LABEL[kind] ?? "صورة"}</text><text x="160" y="185" font-family="sans-serif" font-size="12" text-anchor="middle" fill="#557">${o}</text></svg>`;
  return new Response(svg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=3600" } });
}
