import { notFound, redirect } from "next/navigation";
import { DevFrame } from "../dev-frame";

export default async function ComponentsPage({
  searchParams,
}: {
  searchParams: Promise<{ allStates?: string | string[] }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  if ((await searchParams).allStates !== "1") redirect("/dev/preview");
  return <DevFrame view="components" />;
}
