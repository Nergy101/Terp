import { describe, expect, it } from "vitest";
import { adjacentAttention, orderAttention } from "@/lib/attentionQueue";

describe("attention queue", () => {
  it("orders the most recently raised requests first", () => {
    expect(
      orderAttention(
        [1, 2, 3],
        [
          { sessionId: 1, at: 10 },
          { sessionId: 3, at: 30 },
          { sessionId: 2, at: 20 },
        ],
      ),
    ).toEqual([3, 2, 1]);
  });

  it("retains raise-time ordering after a notification is discarded", () => {
    expect(orderAttention([1, 2], [], { 1: 10, 2: 20 })).toEqual([2, 1]);
  });

  it("wraps in both directions and handles an empty queue", () => {
    expect(adjacentAttention([3, 2, 1], 3, "next")).toBe(2);
    expect(adjacentAttention([3, 2, 1], 1, "next")).toBe(3);
    expect(adjacentAttention([3, 2, 1], 3, "previous")).toBe(1);
    expect(adjacentAttention([3, 2, 1], null, "next")).toBe(3);
    expect(adjacentAttention([], null, "next")).toBeNull();
  });
});
