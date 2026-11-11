import { parseCapture } from "../src/lib/capture/index.ts";

// Synthetic product-sized data only. Run without coverage instrumentation.
const context = {
  today: "2026-10-28",
  now: new Date("2026-10-28T07:00:00.000Z"),
  currentUserId: "mohamed",
  users: [
    { id: "mohamed", nameEn: "Mohamed Yusuf", nameAr: "محمد يوسف" },
    { id: "sara", nameEn: "Sara Ahmed", nameAr: "سارة أحمد" },
    { id: "sarah", nameEn: "Sarah Hassan", nameAr: "ساره حسن" },
    { id: "ali", nameEn: "Ali Hassan", nameAr: "علي حسن" },
    { id: "noor", nameEn: "Noor Ahmed", nameAr: "نور أحمد" },
    { id: "layla", nameEn: "Layla Ali", nameAr: "ليلى علي" },
    { id: "omar", nameEn: "Omar Yusuf", nameAr: "عمر يوسف" },
    { id: "huda", nameEn: "Huda Ahmed", nameAr: "هدى أحمد" },
    { id: "yousif", nameEn: "Yousif Hassan", nameAr: "يوسف حسن" },
    { id: "hassan", nameEn: "Hassan Ahmed", nameAr: "حسن أحمد" },
  ],
  projects: [
    { id: "gala", name: "Gala 2026", status: "ACTIVE" },
    { id: "website", name: "Website Revamp", status: "ACTIVE" },
    { id: "campaign", name: "حملة التسويق", status: "ACTIVE" },
  ],
  holidays: new Set(["2026-10-29", "2026-12-16", "2026-12-17"]),
};

const inputs = [
  ["Prepare Q1 report thursday", "en"],
  ["Sponsor list @Ali #gala tomorrow !", "en"],
  ["Call venue 4pm", "en"],
  ["Fix login bug !!", "en"],
  ["Review Sunday plan next week", "en"],
  ["تجهيز الدعوة @علي #حملة_التسويق الخميس !", "ar"],
  ["مراجعة العقد بكرة الساعة 10", "ar"],
  ["رفع التصاميم ٢٩/١٠ ٤ المساء", "ar"],
  ["Discuss budget @Unknown tomorrow", "en"],
  ["Design invitation @Sara #gala next thursday 4:30pm", "en"],
  ["Plan event @Sara @Ali #gala #Website", "en"],
  ["مراجعة تقرير Q4 @سارة بعد أسبوعين !!", "ar"],
  ["Contact venue at 9", "en"],
  ["تحديث صفحة الحفل #gala ۲۹ تشرين الأول", "ar"],
];
const cases = inputs.map(([input, locale]) => ({
  input,
  context: { ...context, locale },
}));

const warmupCalls = 3_000;
const measuredCalls = 20_000;
let checksum = 0;
for (let index = 0; index < warmupCalls; index++) {
  const current = cases[index % cases.length];
  const parsed = parseCapture(current.input, current.context);
  checksum += parsed.title.length + parsed.tokens.length;
}

const samples = [];
for (let index = 0; index < measuredCalls; index++) {
  const current = cases[index % cases.length];
  const started = performance.now();
  const parsed = parseCapture(current.input, current.context);
  samples.push(performance.now() - started);
  checksum += parsed.title.length + parsed.tokens.length;
}
samples.sort((a, b) => a - b);
const percentile = (fraction) =>
  samples[Math.ceil(samples.length * fraction) - 1];
const round = (value) => Number(value.toFixed(6));
const p99 = percentile(0.99);
const passed = p99 < 1 && checksum > 0;

// Max is reported separately: OS scheduling/GC can interrupt an individual call.
console.log(
  JSON.stringify({
    benchmark: "capture",
    node: process.version,
    users: context.users.length,
    activeProjects: context.projects.length,
    cases: cases.length,
    warmupCalls,
    measuredCalls,
    milliseconds: {
      mean: round(
        samples.reduce((sum, value) => sum + value, 0) / samples.length,
      ),
      p50: round(percentile(0.5)),
      p95: round(percentile(0.95)),
      p99: round(p99),
      max: round(samples.at(-1)),
    },
    gate: "p99 < 1 ms; max reported separately for scheduling/GC noise",
    passed,
  }),
);
if (!passed) process.exitCode = 1;
