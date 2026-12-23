// How time, tokens and estimated cost are written in the window.
const twoDigits = (number) => String(number).padStart(2, "0");

// 47000 -> "47s", 252000 -> "4m 12s", 4839000 -> "1h 20m 39s"
export function formatTime(ms) {
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours) return `${hours}h ${twoDigits(minutes)}m ${twoDigits(seconds)}s`;
  if (minutes) return `${minutes}m ${twoDigits(seconds)}s`;
  return `${seconds}s`;
}

const compactNumber = new Intl.NumberFormat("en-US", { notation: "compact" });

// 850 -> "850", 120000 -> "120k", 1200000 -> "1.2M"
export const formatTokens = (count) => compactNumber.format(count).replace("K", "k");

// 0.85 -> "~$0.85"
export const formatCost = (dollars) => `~$${dollars.toFixed(2)}`;
