import { extractUploadedReference } from './costume-extraction';
import { poseExtractionPrompt } from './workshops';

export { poseExtractionPrompt };
import type { ImageConfig, JobPhase } from './generation';

export async function extractPose(
  config: ImageConfig,
  file: File,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  options: { onJobStatus?: (status: JobPhase, queuePosition?: number) => void; category?: string } = {},
): Promise<File> {
  return extractUploadedReference(config, file, 'pose', poseExtractionPrompt, signal, fetcher, options);
}
