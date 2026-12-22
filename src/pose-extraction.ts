import { extractUploadedReference } from './costume-extraction';
import type { ImageConfig, JobPhase } from './generation';

export const poseExtractionPrompt = `Extract only the body pose from the attached image into a clean pose reference, in the style of a pose-study mannequin sheet.
Show exactly one complete full-body figure as a smooth, matte light-gray mannequin with clean contour line work, centered on a plain white or very light background, with comfortable margins so nothing is cropped at the frame edges.
Preserve the original pose as faithfully as possible: the same single viewpoint and framing, head tilt and facing direction, torso twist, shoulder and hip orientation, weight distribution, every arm, elbow, wrist and hand position, every leg, knee, ankle and foot position, and the same occlusion relationships between limbs and body.
Remove the person's face, hair, skin, identity, clothing, shoes, accessories, props and the original background. The mannequin is unclothed but featureless and non-sexualized, like an artist's pose-reference doll: no facial features, no hair, no garment details, no text, labels or borders.
Do not beautify, straighten, mirror or otherwise change the pose, and do not add extra figures, extra limbs, inset views or other angles.`;

export async function extractPose(
  config: ImageConfig,
  file: File,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  options: { onJobStatus?: (status: JobPhase, queuePosition?: number) => void } = {},
): Promise<File> {
  return extractUploadedReference(config, file, 'pose', poseExtractionPrompt, signal, fetcher, options);
}
