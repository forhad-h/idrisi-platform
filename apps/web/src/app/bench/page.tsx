import { notFound } from "next/navigation";

import { BenchLoader } from "../../components/BenchLoader";

// Off unless the server is started with ENABLE_BENCH_PAGE=true (the
// benchmark test does); read per request, not at build time.
export const dynamic = "force-dynamic";

export default function BenchPage() {
  if (process.env["ENABLE_BENCH_PAGE"] !== "true") notFound();
  return <BenchLoader />;
}
