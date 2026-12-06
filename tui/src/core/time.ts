import { clockPattern, dayKey, dayLabel, listStamp } from "../../shared/TimeFormat.js"

/** HH:MM, or h:mm AM/PM, as the shared `time_format` setting says. */
export function clock(timestamp: number, preference: string) {
  const date = new Date(timestamp * 1000)
  const pattern = clockPattern(preference, "HH:mm")
  const hours = date.getHours()
  const minutes = String(date.getMinutes()).padStart(2, "0")
  if (pattern === "h:mm AP") return `${hours % 12 === 0 ? 12 : hours % 12}:${minutes} ${hours < 12 ? "AM" : "PM"}`
  return `${String(hours).padStart(2, "0")}:${minutes}`
}

/** The rail's stamp: the time today, "Yesterday", a weekday, then a short date. */
export function railStamp(timestamp: number | undefined, now: Date, preference: string) {
  if (!timestamp) return ""
  return listStamp(timestamp, now, clockPattern(preference, "HH:mm"), "dd/MM/yyyy")
}

export { dayKey, dayLabel }
