import { expect, test } from "bun:test";
import { lineText } from "../src/patch.ts";

const patch = `diff --git a/src/cart.ts b/src/cart.ts
index 1111111..2222222 100644
--- a/src/cart.ts
+++ b/src/cart.ts
@@ -1,5 +1,7 @@
-export function total(items: { price: number; qty: number }[]) {
+export function total(items: { price: number; qty: number }[], coupon?: string) {
   let sum = 0;
   for (const i of items) sum += i.price * i.qty;
+  if (coupon == "HALF") sum = sum / 2;
+  const tax = sum * 0.0825;
-  return sum;
+  return sum + tax;
 }
\\ No newline at end of file
@@ -20,2 +22,3 @@ export const other = 1;
 const a = 1;
+const b = 2;
 const c = 3;
`;

test("finds added lines on the new side", () => {
  expect(lineText(patch, "new", 4)).toBe(`  if (coupon == "HALF") sum = sum / 2;`);
  expect(lineText(patch, "new", 6)).toBe("  return sum + tax;");
});

test("finds context lines on either side", () => {
  expect(lineText(patch, "new", 2)).toBe("  let sum = 0;");
  expect(lineText(patch, "old", 2)).toBe("  let sum = 0;");
  expect(lineText(patch, "new", 7)).toBe("}");
});

test("finds removed lines on the old side", () => {
  expect(lineText(patch, "old", 1)).toBe("export function total(items: { price: number; qty: number }[]) {");
  expect(lineText(patch, "old", 4)).toBe("  return sum;");
});

test("tracks line numbers across hunks", () => {
  expect(lineText(patch, "new", 23)).toBe("const b = 2;");
  expect(lineText(patch, "old", 21)).toBe("const c = 3;");
});

test("returns undefined for lines the diff doesn't show", () => {
  expect(lineText(patch, "new", 12)).toBeUndefined();
  expect(lineText("", "new", 1)).toBeUndefined();
});
