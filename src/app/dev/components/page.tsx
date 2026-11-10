import { notFound } from "next/navigation";
import { DevFrame } from "../dev-frame";

export default function ComponentsPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevFrame view="components" />;
}
