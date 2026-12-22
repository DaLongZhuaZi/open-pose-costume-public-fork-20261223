import { generateReferenceImage, ImageGenerationError, validateReferenceFile } from './generation';
import type { ImageConfig, JobPhase, UploadedImageReference } from './generation';
import type { Kind } from './types';

export const costumeExtractionPrompt = `Extract the complete outfit from the attached image into a clean clothing reference on a plain white background.
Show only the garments, shoes and outfit accessories, arranged as an unobstructed, front-facing flat lay or invisible-body product display.
Remove the person, face, hair, skin, body parts, mannequin and original background. Do not include any human figure.
Preserve the original garment design, silhouette, cut, fit/looseness, length, proportions, colors, fabric texture, patterns and decorative details as faithfully as possible. Do not slim, reshape or beautify the garments to a model template, do not change a loose fit to slim or vice versa, and do not recolor.
Keep all visible outfit pieces together in one image. Do not invent additional clothing or accessories, and do not invent unseen parts of occluded pieces beyond what is visible. No text, labels, logos added or borders.`;

const uploadTitles: Record<Kind, UploadedImageReference['title']> = {
  pose: { zh: '上传的姿势', en: 'Uploaded pose' },
  costume: { zh: '上传的服饰', en: 'Uploaded outfit' },
  character: { zh: '上传的人物', en: 'Uploaded character' },
};
const uploadLabels: Record<Kind, UploadedImageReference['variant']['label']> = {
  pose: { zh: '姿势', en: 'Pose' },
  costume: { zh: '服饰', en: 'Outfit' },
  character: { zh: '人物', en: 'Character' },
};

export async function extractUploadedReference(
  config: ImageConfig,
  file: File,
  kind: Kind,
  prompt: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  options: { onJobStatus?: (status: JobPhase, queuePosition?: number) => void; category?: string } = {},
): Promise<File> {
  const reference: UploadedImageReference = {
    kind,
    file,
    title: uploadTitles[kind],
    keywords: { zh: '', en: '' },
    variant: {
      id: `${kind}-upload`,
      angle: 'front',
      label: uploadLabels[kind],
      thumbnail: '',
      image: '',
      original: '',
    },
  };
  const source = await generateReferenceImage(
    { ...config, size: '1024x1536' },
    [reference],
    prompt,
    signal,
    fetcher,
    { ...options, category: options.category || `${kind}-extract` },
  );
  signal.throwIfAborted();
  const response = await fetcher(source, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
  });
  if (!response.ok) throw new ImageGenerationError('invalidResult');
  const blob = await response.blob();
  const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[blob.type];
  if (!extension) throw new ImageGenerationError('invalidResult');
  const extracted = new File([blob], `${kind}-extracted.${extension}`, { type: blob.type });
  await validateReferenceFile(extracted, kind);
  signal.throwIfAborted();
  return extracted;
}

export async function extractCostume(
  config: ImageConfig,
  file: File,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  options: { onJobStatus?: (status: JobPhase, queuePosition?: number) => void; category?: string } = {},
): Promise<File> {
  return extractUploadedReference(config, file, 'costume', costumeExtractionPrompt, signal, fetcher, options);
}
