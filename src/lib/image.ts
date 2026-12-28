/** Downscale a camera photo to a ~1280px JPEG (≈150–300 KB) so uploads work on weak mobile data. */
export async function toJpeg(file: File, max = 1280, quality = 0.72): Promise<Blob> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) { if (file.type === "image/jpeg") return file; throw new Error("unsupported image"); }
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", quality));
}
