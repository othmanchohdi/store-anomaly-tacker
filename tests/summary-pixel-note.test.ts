import { describe, expect, it } from "vitest";
import { cardFromEvaluation, pixelStartNote } from "../app/lib/summary";

const NOTE = "The app pixel is sending data. Checks use full days, starting Jan 2.";

describe("funnel card note while the pixel's first full day hasn't started", () => {
  it("says the pixel is sending data and when checks start", () => {
    expect(pixelStartNote({ firstEventAt: new Date(), coverageFrom: "2027-01-02", today: "2027-01-01" })).toBe(NOTE);
  });

  it("stays quiet before the first event and once full days have started", () => {
    expect(pixelStartNote({ firstEventAt: null, coverageFrom: null, today: "2027-01-01" })).toBeNull();
    expect(pixelStartNote({ firstEventAt: new Date(), coverageFrom: "2027-01-02", today: "2027-01-02" })).toBeNull();
  });

  it("replaces 'waiting for data' on no_data and missing evaluations only", () => {
    const noData = { metricKey: "add_to_cart_rate", date: "2027-01-01", status: "skipped", skipReason: "no_data" } as any;
    const low = { ...noData, skipReason: "low_traffic" };
    expect(cardFromEvaluation("Add-to-cart rate", noData, { pixelNote: NOTE }).note).toBe(NOTE);
    expect(cardFromEvaluation("Add-to-cart rate", undefined, { pixelNote: NOTE }).note).toBe(NOTE);
    expect(cardFromEvaluation("Add-to-cart rate", low, { pixelNote: NOTE }).note).toMatch(/minimum sessions/);
    expect(cardFromEvaluation("Add-to-cart rate", noData).note).toBe("Waiting for data from the app pixel.");
  });
});
