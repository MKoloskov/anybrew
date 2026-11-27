/** Picture types we accept, with the file extension used on disk. */
export const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
/** Largest picture accepted. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** Most pictures attached to one message of a request. */
export const MAX_MESSAGE_PICTURES = 10;
/** Most pictures one account may have uploaded and not yet sent with a message. */
export const MAX_WAITING_PICTURES = 20;
/** An uploaded picture that was never sent with a message is removed after this time. */
export const WAITING_PICTURE_MS = 24 * 60 * 60 * 1000;
