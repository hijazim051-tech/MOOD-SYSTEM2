import type { NewOrderEntry } from "./newOrderDrafts";

export type OfferEntry = NewOrderEntry & { offerWrapping?: Record<string, number> };
export type DisplayOffer = {
  id: string;
  branch_id: string;
  name: string;
  normal_price: number;
  sale_price: number;
  photo: string;
  notes: string;
  updated_at: string;
};
export type OfferEditor = { branchId: string; offer?: DisplayOffer; entries?: OfferEntry[] };

export async function readOfferPhoto(file: File) {
  if (!file.type.startsWith("image/") || file.size > 12 * 1024 * 1024) {
    throw new Error("اختار صورة حجمها أقل من 12 ميغابايت.");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("تعذر تجهيز الصورة.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const photo = canvas.toDataURL("image/webp", 0.74);
    if (!photo.startsWith("data:image/webp;") || photo.length > 650000) {
      throw new Error("تعذر ضغط الصورة. جرّب صورة أصغر.");
    }
    return photo;
  } finally {
    bitmap.close();
  }
}
