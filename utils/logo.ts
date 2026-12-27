/** Firestore keeps the logo inside the record, so it must stay small. The same limit is in firestore.rules. */
const MAX = 90000;

/** Makes a picture small enough for the top of a letter. A see-through background is kept when it fits. */
export async function smallLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => no(new Error('not a picture'));
      i.src = url;
    });
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('empty picture');
    for (const [side, type, quality] of [[480, 'image/png', 1], [320, 'image/png', 1], [480, 'image/jpeg', 0.85], [320, 'image/jpeg', 0.7]] as const) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * scale));
      c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('no canvas');
      if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const data = c.toDataURL(type, quality);
      if (data.length <= MAX) return data;
    }
    throw new Error('too large');
  } finally {
    URL.revokeObjectURL(url);
  }
}
