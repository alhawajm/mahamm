import { notFound } from "next/navigation";
import { DevFrame } from "../dev-frame";

export default function PreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevFrame view="preview" />;
}
