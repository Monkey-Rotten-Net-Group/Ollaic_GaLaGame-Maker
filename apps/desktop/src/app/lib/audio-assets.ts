export const AUDIO_EXTENSIONS = ['mp3', 'ogg', 'wav', 'flac', 'aac', 'opus'];

export function isAudioExt(extension: string): boolean {
  return AUDIO_EXTENSIONS.includes(extension.toLowerCase().replace(/^\./, ''));
}
