import { Platform, useColorScheme } from "react-native";
import type { Tone } from "./lib/format";

/** Design-system colours (same tokens as the online dashboard). */
const light = {
  teal: "#0E7C7B",
  tealSoft: "#E3F2F1",
  ink: "#0B1F2A",
  muted: "#4A5D6B",
  page: "#F6F8F9",
  card: "#FFFFFF",
  border: "#D5DEE4",
  critical: "#B43A1E",
  criticalSoft: "#FBEAE5",
  warning: "#9A6200",
  warningSoft: "#FDF3DC",
  ok: "#1F7A46",
  okSoft: "#E4F4EA",
  info: "#005BD3",
  infoSoft: "#E5EFFD",
};

const dark: typeof light = {
  teal: "#2DD4BF",
  tealSoft: "#0F2F33",
  ink: "#E6EEF2",
  muted: "#9FB3BF",
  page: "#0B1620",
  card: "#10202C",
  border: "#22384A",
  critical: "#FF8A65",
  criticalSoft: "#3A1C14",
  warning: "#F2B84B",
  warningSoft: "#33270F",
  ok: "#5ED39A",
  okSoft: "#123024",
  info: "#7FB0FF",
  infoSoft: "#14243D",
};

export type Palette = typeof light;

export function usePalette(): Palette {
  return useColorScheme() === "dark" ? dark : light;
}

export function toneColors(p: Palette, tone: Tone) {
  switch (tone) {
    case "critical":
      return { fg: p.critical, bg: p.criticalSoft };
    case "warning":
      return { fg: p.warning, bg: p.warningSoft };
    case "ok":
      return { fg: p.ok, bg: p.okSoft };
    case "info":
      return { fg: p.info, bg: p.infoSoft };
    default:
      return { fg: p.muted, bg: p.page };
  }
}

// TODO: bundle JetBrains Mono with expo-font to match the design system exactly.
export const mono = { fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }) };
