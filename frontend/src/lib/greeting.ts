// IST-based greeting helper. The exact same time bands are used by
// the mobile app (mobile/lib/screens/attendance.dart) so the message
// the employee sees on the web matches what they see in the app.
//
// Bands chosen to match Indian conversational norms:
//   05:00 - 11:59  Good morning
//   12:00 - 16:59  Good afternoon
//   17:00 - 20:59  Good evening
//   21:00 - 04:59  Hello (late-night catchall — kitchen evening
//                  staff often check out around 11 PM-12 AM)

export function istHour(): number {
  // IST = UTC + 5:30
  const now = new Date();
  const utcMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  const istMin = (utcMin + 5 * 60 + 30) % (24 * 60);
  return Math.floor(istMin / 60);
}

export function timeOfDayLabel(hour: number = istHour()): "morning" | "afternoon" | "evening" | "hello" {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 21) return "evening";
  return "hello";
}

/** Returns the check-in greeting headline + subtitle for the given name. */
export function checkInGreeting(name: string | null | undefined): {
  emoji: string;
  headline: string;
  subtitle: string;
} {
  const first = (name || "").trim().split(/\s+/)[0] || "there";
  switch (timeOfDayLabel()) {
    case "morning":
      return {
        emoji: "🌅",
        headline: `Good morning, ${first}!`,
        subtitle: "Have a great shift today.",
      };
    case "afternoon":
      return {
        emoji: "☀️",
        headline: `Good afternoon, ${first}!`,
        subtitle: "Hope your shift goes well.",
      };
    case "evening":
      return {
        emoji: "🌆",
        headline: `Good evening, ${first}!`,
        subtitle: "Have a smooth shift.",
      };
    default:
      return {
        emoji: "👋",
        headline: `Hello, ${first}!`,
        subtitle: "Have a good shift.",
      };
  }
}

/** Returns the check-out greeting headline + subtitle for the given name. */
export function checkOutGreeting(name: string | null | undefined): {
  emoji: string;
  headline: string;
  subtitle: string;
} {
  const first = (name || "").trim().split(/\s+/)[0] || "there";
  switch (timeOfDayLabel()) {
    case "morning":
    case "afternoon":
      return {
        emoji: "👋",
        headline: `Goodbye, ${first}!`,
        subtitle: "Thank you for today's work.",
      };
    case "evening":
      return {
        emoji: "🌙",
        headline: `Goodbye, ${first}!`,
        subtitle: "Have a restful evening — thank you for today.",
      };
    default:
      return {
        emoji: "🌙",
        headline: `Goodbye, ${first}!`,
        subtitle: "Get some rest — thank you for today.",
      };
  }
}
