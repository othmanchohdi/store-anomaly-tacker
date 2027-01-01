import { describe, expect, it } from "vitest";
import { ANDROID_CHANNEL_ID, buildPushMessages, chunk, parseTickets } from "../app/lib/push-message";

const a1 = { id: "a1", title: "Add-to-cart rate fell 30%", severity: "critical", category: "storefront", likelyCause: "Cart button may be broken." };
const a2 = { id: "a2", title: "Meta purchases fell", severity: "critical", category: "tracking", likelyCause: "Pixel." };

describe("push messages", () => {
  it("sends one message per phone, linking to the anomaly when there is one", () => {
    const msgs = buildPushMessages(["t1", "t2"], [a1], "Demo Store", "demo.myshopify.com");
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toMatchObject({
      to: "t1",
      title: "Critical: Add-to-cart rate fell 30%",
      body: "Cart button may be broken.",
      channelId: ANDROID_CHANNEL_ID,
      data: { type: "anomaly", anomalyId: "a1", shopDomain: "demo.myshopify.com" },
    });
  });

  it("groups several anomalies into one notification", () => {
    const [m] = buildPushMessages(["t1"], [a1, a2], "Demo Store", "demo.myshopify.com");
    expect(m.title).toBe("2 new anomalies on Demo Store");
    expect(m.body).toContain("Meta purchases fell");
    expect(m.data.anomalyId).toBeNull();
  });

  it("sends nothing without phones or anomalies", () => {
    expect(buildPushMessages([], [a1], "S", "d")).toEqual([]);
    expect(buildPushMessages(["t"], [], "S", "d")).toEqual([]);
  });

  it("splits into Expo-sized batches", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("reads tickets and spots phones that removed the app", () => {
    const msgs = buildPushMessages(["t1", "t2", "t3"], [a1], "S", "d");
    const r = parseTickets(msgs, {
      data: [
        { status: "ok", id: "x" },
        { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
        { status: "error", message: "too big", details: { error: "MessageTooBig" } },
      ],
    });
    expect(r.sent).toBe(1);
    expect(r.invalidTokens).toEqual(["t2"]);
    expect(r.errors).toEqual(["DeviceNotRegistered", "MessageTooBig"]);
    expect(parseTickets(msgs, { errors: [] }).errors).toHaveLength(1);
  });
});
