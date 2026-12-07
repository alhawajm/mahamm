import { DayPicker, type DayPickerProps } from "@daypicker/react";
import { ar, enUS } from "@daypicker/react/locale";

export default function DatePickerCalendar({
  language,
  ...props
}: DayPickerProps & { language: "en" | "ar" }) {
  return <DayPicker {...props} locale={language === "ar" ? ar : enUS} />;
}
