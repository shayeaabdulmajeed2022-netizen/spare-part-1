import { describe, expect, it, vi } from "vitest";
import { attachedImages, offlinePlan, runOfflinePreparation } from "./offline-preparation";

describe("bulk offline preparation", () => {
  it("only includes pages permitted to this user", () => {
    const plan = offlinePlan((permission) => permission === "local_orders_view");
    expect(plan.pages).toEqual(["/local-orders"]);
    expect(plan.datasets.map((d) => d.table)).toEqual(["materials", "local_orders"]);
    expect(offlinePlan(() => false)).toEqual({ pages: [], datasets: [] });
  });
  it("keeps every attached photo rather than a first-photo or 3000-image limit", () => {
    const photos = Array.from({ length: 3501 }, (_, i) => `image-${i}.jpg`);
    expect(attachedImages([{ images: photos }, { images: JSON.stringify(["image-0.jpg", "extra.jpg"]) }])).toHaveLength(3502);
  });
  it("saves all dataset rows, all photos and each permitted page", async () => {
    const save = vi.fn(async () => {});
    const image = vi.fn(async () => {});
    const page = vi.fn(async () => {});
    const rows = [{ id: 7, images: ["front.jpg", "side.jpg"] }];
    const result = await runOfflinePreparation(offlinePlan((p) => p === "local_orders_view"), {
      read: async () => rows, save, imageUrl: (key) => `https://images.test/${key}`, cacheImage: image, cachePage: page,
    }, new AbortController().signal, () => {});
    expect(save).toHaveBeenCalledWith("materials", rows);
    expect(save).toHaveBeenCalledWith("local_orders", rows);
    expect(image.mock.calls).toHaveLength(2);
    expect(page).toHaveBeenCalledWith("/local-orders");
    expect(result).toEqual({ rows: 2, images: 2, pages: 1, failures: [], complete: true });
  });
  it("never reports complete when storage is full", async () => {
    const result = await runOfflinePreparation(offlinePlan((p) => p === "local_orders_view"), {
      read: async () => [{ id: 1 }], save: async () => { throw new Error("quota exceeded"); },
      imageUrl: (key) => key, cacheImage: async () => {}, cachePage: async () => {},
    }, new AbortController().signal, () => {});
    expect(result.complete).toBe(false);
    expect(result.rows).toBe(0);
    expect(result.failures).toHaveLength(2);
  });
  it("preserves partial data on a failed image and downloads it on retry", async () => {
    const cache = new Set<string>();
    let fail = true;
    const io = {
      read: async () => [{ id: 1, images: ["front", "side"] }], save: async () => {}, imageUrl: (key: string) => key,
      cacheImage: async (url: string) => { if (fail && url === "side") throw new Error("network failed"); cache.add(url); },
      cachePage: async () => {},
    };
    const plan = offlinePlan((p) => p === "local_orders_view");
    const first = await runOfflinePreparation(plan, io, new AbortController().signal, () => {});
    expect(first.complete).toBe(false);
    expect(cache.has("front")).toBe(true);
    fail = false;
    const second = await runOfflinePreparation(plan, io, new AbortController().signal, () => {});
    expect(second.complete).toBe(true);
    expect(cache.size).toBe(2);
  });
  it("does not fetch or overwrite snapshots after cancellation", async () => {
    const abort = new AbortController(); abort.abort();
    const save = vi.fn(async () => {});
    const read = vi.fn(async () => []);
    await expect(runOfflinePreparation(offlinePlan(() => true), {
      read, save, imageUrl: (key) => key, cacheImage: async () => {}, cachePage: async () => {},
    }, abort.signal, () => {})).rejects.toThrow("تم إيقاف التحميل");
    expect(read).not.toHaveBeenCalled(); expect(save).not.toHaveBeenCalled();
  });
  it("filters empty image URLs so progress reaches total cleanly", async () => {
    const snapshots: { current: number; total: number }[] = [];
    const result = await runOfflinePreparation(offlinePlan((p) => p === "local_orders_view"), {
      read: async () => [{ id: 1, images: ["good.jpg", "empty.jpg"] }],
      save: async () => {},
      imageUrl: (key) => (key === "empty.jpg" ? "" : `https://images.test/${key}`),
      cacheImage: async () => {},
      cachePage: async () => {},
    }, new AbortController().signal, (p) => snapshots.push({ current: p.current, total: p.total }));
    expect(result).toEqual({ rows: 2, images: 1, pages: 1, failures: [], complete: true });
    const last = snapshots[snapshots.length - 1];
    expect(last.current).toBe(last.total);
  });
  it("includes image filename in failure details for retry clarity", async () => {
    const result = await runOfflinePreparation(offlinePlan((p) => p === "local_orders_view"), {
      read: async () => [{ id: 1, images: ["bearing-1300002503.jpg"] }],
      save: async () => {},
      imageUrl: (key) => `https://images.test/materials/${key}`,
      cacheImage: async () => { throw new Error("HTTP 404"); },
      cachePage: async () => {},
    }, new AbortController().signal, () => {});
    expect(result.complete).toBe(false);
    expect(result.failures[0]).toContain("bearing-1300002503.jpg");
    expect(result.failures[0]).toContain("HTTP 404");
  });
});